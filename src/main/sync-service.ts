// @env node
import type {
  AppSettings,
  CustomRule,
  DismissedEntry,
  NotificationItem,
  RuleAction,
  SyncStatus,
  ThreadEnrichment,
} from '../shared/types'
import type { AppDatabase } from './database'
import type { GitHubGateway } from './github-client'
import { DEFAULT_POLL_INTERVAL_MS, ENRICHMENT_TTL_MS, ITEM_REFRESH_COOLDOWN_MS } from '../shared/constants'
import { sortNotificationsByDate } from '../shared/filter'
import { evaluateNotificationRules } from '../shared/rules'
import { stripNotificationReferrer } from '../shared/url'
import { getEnrichmentCacheKey } from './github-client'

export interface SyncEvents {
  onNotifications: (items: NotificationItem[]) => void
  onDismissed: (entries: DismissedEntry[]) => void
  onSyncStatus: (status: SyncStatus) => void
  onUnreadCount: (count: number) => void
}

function hydrateItemEnrichment(
  rawItem: NotificationItem,
  db: AppDatabase,
  pinnedIds: ReadonlySet<string>,
  now: number,
): { item: NotificationItem, needsFetch: boolean } {
  const item: NotificationItem = {
    ...rawItem,
    pinned: pinnedIds.has(rawItem.id),
  }
  const cacheKey = getEnrichmentCacheKey(item)
  if (!cacheKey)
    return { item, needsFetch: false }

  const cached = db.getEnrichment(cacheKey)
  const isFresh = Boolean(
    cached
    && cached.updatedAt === item.updatedAt
    && now - cached.fetchedAt < ENRICHMENT_TTL_MS,
  )

  if (cached) {
    item.enrichment = cached
    if (isFresh && cached.canonicalUrl)
      item.subjectUrl = stripNotificationReferrer(cached.canonicalUrl)
  }

  return { item, needsFetch: !isFresh }
}

function attachCachedEnrichment(
  items: NotificationItem[],
  db: AppDatabase,
  pinnedIds: ReadonlySet<string>,
  now: number,
): { enriched: NotificationItem[], needsFetch: NotificationItem[] } {
  const enriched: NotificationItem[] = []
  const needsFetch: NotificationItem[] = []

  for (const rawItem of items) {
    const hydrated = hydrateItemEnrichment(rawItem, db, pinnedIds, now)
    enriched.push(hydrated.item)
    if (hydrated.needsFetch)
      needsFetch.push(hydrated.item)
  }

  return { enriched, needsFetch }
}

function mergeFreshEnrichment(
  items: NotificationItem[],
  fetched: Map<string, ThreadEnrichment>,
): void {
  for (const item of items) {
    const cacheKey = getEnrichmentCacheKey(item)
    const fresh = cacheKey
      ? fetched.get(cacheKey)
      : undefined
    if (!fresh)
      continue
    item.enrichment = fresh
    if (fresh.canonicalUrl)
      item.subjectUrl = stripNotificationReferrer(fresh.canonicalUrl)
  }
}

function mergePageWithCached(
  pageItems: NotificationItem[],
  cachedItems: NotificationItem[],
): NotificationItem[] {
  if (cachedItems.length === 0)
    return pageItems

  const merged = new Map<string, NotificationItem>()
  for (const item of pageItems)
    merged.set(item.id, item)
  for (const item of cachedItems) {
    if (!merged.has(item.id))
      merged.set(item.id, item)
  }
  return Array.from(merged.values())
}

export class SyncService {
  private gateway: GitHubGateway | null = null
  private pollTimer: ReturnType<typeof setTimeout> | null = null
  private syncing = false
  private inFlightItems: NotificationItem[] | null = null
  private syncRemovedIds = new Set<string>()
  private syncReadAt = new Map<string, string>()
  private syncRefreshedEnrichment = new Map<string, ThreadEnrichment>()
  private refreshingIds = new Set<string>()
  private lastRefreshedAt = new Map<string, number>()
  private status: SyncStatus = {
    syncing: false,
    enriching: false,
    progressPages: 0,
    progressCount: 0,
    dismissedLastSync: 0,
  }

  constructor(
    private readonly db: AppDatabase,
    private readonly events: SyncEvents,
  ) {
    const lastSynced = this.db.getKv('last_synced_at')
    if (lastSynced)
      this.status.lastSyncedAt = lastSynced
  }

  setGateway(gateway: GitHubGateway | null): void {
    this.gateway = gateway
    this.stopPolling()
    if (gateway)
      this.scheduleNextPoll()
  }

  getStatus(): SyncStatus {
    return { ...this.status }
  }

  getNotifications(): NotificationItem[] {
    return this.inFlightItems
      ? [...this.inFlightItems]
      : this.db.getNotifications()
  }

  private applyLocalSyncMutations(items: NotificationItem[]): NotificationItem[] {
    const pinnedIds = this.db.getPinnedIds()
    const next: NotificationItem[] = []
    for (const item of items) {
      if (this.syncRemovedIds.has(item.id))
        continue
      const readAt = this.syncReadAt.get(item.id)
      const refreshed = this.syncRefreshedEnrichment.get(item.id)
      next.push({
        ...item,
        pinned: pinnedIds.has(item.id),
        unread: readAt ? false : item.unread,
        lastReadAt: readAt ?? item.lastReadAt,
        enrichment: refreshed ?? item.enrichment,
        subjectUrl: refreshed?.canonicalUrl
          ? stripNotificationReferrer(refreshed.canonicalUrl)
          : item.subjectUrl,
      })
    }
    return next
  }

  private emitStatus(patch: Partial<SyncStatus>): void {
    this.status = {
      ...this.status,
      ...patch,
    }
    this.events.onSyncStatus({ ...this.status })
  }

  private emitNotifications(items: NotificationItem[]): void {
    const sorted = sortNotificationsByDate(items)
    this.events.onNotifications(sorted)
    const unread = sorted.filter(i => i.unread).length
    this.events.onUnreadCount(unread)
  }

  stopPolling(): void {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer)
      this.pollTimer = null
    }
  }

  scheduleNextPoll(nextPollAtIso?: string): void {
    this.stopPolling()
    if (!this.gateway)
      return

    let delay = DEFAULT_POLL_INTERVAL_MS
    if (nextPollAtIso) {
      const target = Date.parse(nextPollAtIso)
      if (!Number.isNaN(target))
        delay = Math.max(15_000, target - Date.now() + 1000)
    }

    this.pollTimer = setTimeout(() => {
      void this.sync(false)
    }, delay)
  }

  private async enrichMissingThreads(
    enriched: NotificationItem[],
    needsFetch: NotificationItem[],
  ): Promise<void> {
    if (needsFetch.length === 0 || !this.gateway)
      return

    this.emitStatus({ enriching: true })
    const fetched = await this.gateway.enrichThreads(needsFetch)
    for (const [cacheKey, enrichment] of fetched.entries())
      this.db.setEnrichment(cacheKey, enrichment)
    mergeFreshEnrichment(enriched, fetched)
  }

  async sync(force = false): Promise<void> {
    if (!this.gateway || this.syncing)
      return

    const cachedItems = this.db.getNotifications()
    this.syncing = true
    this.syncRemovedIds.clear()
    this.syncReadAt.clear()
    this.syncRefreshedEnrichment.clear()
    this.inFlightItems = sortNotificationsByDate(cachedItems)
    this.stopPolling()
    this.emitStatus({
      syncing: true,
      enriching: false,
      progressPages: 0,
      progressCount: 0,
      error: undefined,
      dismissedLastSync: 0,
    })

    let nextPollAt: string | undefined
    let receivedAnyPage = false

    try {
      const listResult = await this.gateway.listAllNotifications({
        force,
        onPage: (itemsSoFar, page) => {
          receivedAnyPage = true
          this.emitStatus({
            progressPages: page,
            progressCount: itemsSoFar.length,
          })
          const { enriched } = attachCachedEnrichment(itemsSoFar, this.db, this.db.getPinnedIds(), Date.now())
          const merged = this.applyLocalSyncMutations(mergePageWithCached(enriched, cachedItems))
          this.inFlightItems = sortNotificationsByDate(merged)
          this.emitNotifications(this.inFlightItems)
        },
      })

      nextPollAt = listResult.nextPollAt

      if (listResult.throttled || listResult.notModified) {
        this.emitStatus({
          syncing: false,
          enriching: false,
          nextPollAt,
        })
        return
      }

      const { enriched, needsFetch } = attachCachedEnrichment(
        this.applyLocalSyncMutations(listResult.items),
        this.db,
        this.db.getPinnedIds(),
        Date.now(),
      )
      const preEnrich = sortNotificationsByDate(enriched)
      this.inFlightItems = preEnrich
      this.db.replaceNotifications(preEnrich)
      this.emitNotifications(preEnrich)

      await this.enrichMissingThreads(enriched, needsFetch)

      const readyForRules = this.applyLocalSyncMutations(enriched)
      const { kept, dismissedEntries } = await this.applyAutoDismiss(
        readyForRules,
        this.db.getSettings(),
        this.db.getCustomRules(),
      )

      const finalKept = sortNotificationsByDate(this.applyLocalSyncMutations(kept))
      this.db.replaceNotifications(finalKept)
      this.inFlightItems = null
      if (dismissedEntries.length > 0) {
        this.db.addDismissedEntries(dismissedEntries)
        this.events.onDismissed(this.db.getDismissedLog())
      }

      const syncedAt = new Date().toISOString()
      this.db.setKv('last_synced_at', syncedAt)

      this.emitNotifications(finalKept)
      this.emitStatus({
        syncing: false,
        enriching: false,
        lastSyncedAt: syncedAt,
        nextPollAt,
        dismissedLastSync: dismissedEntries.length,
      })
    }
    catch (error) {
      if (receivedAnyPage && this.inFlightItems)
        this.db.replaceNotifications(this.applyLocalSyncMutations(this.inFlightItems))
      const message = error instanceof Error
        ? error.message
        : String(error)
      this.emitStatus({
        syncing: false,
        enriching: false,
        error: message,
      })
    }
    finally {
      this.syncing = false
      this.inFlightItems = null
      this.syncRemovedIds.clear()
      this.syncReadAt.clear()
      this.syncRefreshedEnrichment.clear()
      this.scheduleNextPoll(nextPollAt)
    }
  }

  private async executeRuleAction(id: string, action: RuleAction): Promise<boolean> {
    if (!this.gateway)
      return false
    try {
      if (action === 'markDone') {
        await this.gateway.markDone(id)
      }
      else if (action === 'markRead') {
        await this.gateway.markRead(id)
      }
      else if (action === 'unsubscribe') {
        await this.gateway.unsubscribe(id)
        await this.gateway.markDone(id)
      }
      return true
    }
    catch {
      return false
    }
  }

  private async applyAutoDismiss(
    items: NotificationItem[],
    settings: AppSettings,
    customRules: CustomRule[],
  ): Promise<{ kept: NotificationItem[], dismissedEntries: DismissedEntry[] }> {
    const kept: NotificationItem[] = []
    const dismissedEntries: DismissedEntry[] = []
    const now = Date.now()
    const nowIso = new Date(now).toISOString()

    for (const item of items) {
      const match = evaluateNotificationRules(item, settings, customRules, now)
      if (!match) {
        kept.push({ ...item, dryRunMatch: undefined })
        continue
      }

      if (settings.dryRun) {
        kept.push({ ...item, dryRunMatch: match })
        continue
      }

      const succeeded = await this.executeRuleAction(item.id, match.action)
      if (!succeeded) {
        kept.push(item)
        continue
      }

      dismissedEntries.push({
        id: `${item.id}:${now}`,
        notificationId: item.id,
        repoFullName: item.repoFullName,
        title: item.title,
        reason: item.reason,
        subjectKind: item.subjectKind,
        subjectNumber: item.subjectNumber,
        subjectUrl: item.subjectUrl,
        ruleId: match.ruleId,
        ruleName: match.ruleName,
        action: match.action,
        dismissedAt: nowIso,
        dryRun: false,
      })

      if (match.action === 'markRead')
        kept.push({ ...item, unread: false, dryRunMatch: undefined })
    }

    return { kept, dismissedEntries }
  }

  reEvaluateDryRunBadges(): void {
    const settings = this.db.getSettings()
    const customRules = this.db.getCustomRules()
    const now = Date.now()
    const source = this.inFlightItems ?? this.db.getNotifications()
    const current = source.map((item) => {
      if (!settings.dryRun || !settings.autoDismissEnabled)
        return { ...item, dryRunMatch: undefined }
      const match = evaluateNotificationRules(item, settings, customRules, now)
      return { ...item, dryRunMatch: match ?? undefined }
    })
    if (this.inFlightItems !== null)
      this.inFlightItems = current
    else
      this.db.replaceNotifications(current)
    this.emitNotifications(current)
  }

  async markRead(id: string): Promise<void> {
    const lastReadAt = new Date().toISOString()
    if (this.syncing)
      this.syncReadAt.set(id, lastReadAt)

    const dbTarget = this.db.getNotifications().find(item => item.id === id)
    if (dbTarget && dbTarget.unread) {
      this.db.upsertNotification({
        ...dbTarget,
        unread: false,
        lastReadAt,
      })
    }

    if (this.inFlightItems !== null) {
      let changed = false
      this.inFlightItems = this.inFlightItems.map((item) => {
        if (item.id !== id || !item.unread)
          return item
        changed = true
        return { ...item, unread: false, lastReadAt }
      })
      if (changed)
        this.emitNotifications(this.inFlightItems)
    }
    else if (dbTarget && dbTarget.unread) {
      this.emitNotifications(this.db.getNotifications())
    }

    if (this.gateway)
      await this.gateway.markRead(id).catch(() => {})
  }

  async markDone(id: string): Promise<void> {
    await this.markManyDone([id])
  }

  async markManyDone(ids: string[]): Promise<void> {
    if (ids.length === 0)
      return
    const idSet = new Set(ids)
    if (this.syncing) {
      for (const id of ids)
        this.syncRemovedIds.add(id)
    }
    this.db.removeNotifications(ids)

    if (this.inFlightItems !== null) {
      this.inFlightItems = this.inFlightItems.filter(item => !idSet.has(item.id))
      this.emitNotifications(this.inFlightItems)
    }
    else {
      this.emitNotifications(this.db.getNotifications())
    }

    if (this.gateway)
      await Promise.allSettled(ids.map(id => this.gateway!.markDone(id)))
  }

  async unsubscribe(id: string): Promise<void> {
    if (this.syncing)
      this.syncRemovedIds.add(id)
    this.db.removeNotifications([id])

    if (this.inFlightItems !== null) {
      this.inFlightItems = this.inFlightItems.filter(item => item.id !== id)
      this.emitNotifications(this.inFlightItems)
    }
    else {
      this.emitNotifications(this.db.getNotifications())
    }

    if (this.gateway) {
      await this.gateway.unsubscribe(id).catch(() => {})
      await this.gateway.markDone(id).catch(() => {})
    }
  }

  togglePin(id: string): boolean {
    const pinnedIds = this.db.getPinnedIds()
    const nextPinned = !pinnedIds.has(id)
    this.db.setPinned(id, nextPinned)

    const dbTarget = this.db.getNotifications().find(item => item.id === id)
    if (dbTarget)
      this.db.upsertNotification({ ...dbTarget, pinned: nextPinned })

    if (this.inFlightItems !== null) {
      this.inFlightItems = this.inFlightItems.map(item => (item.id === id
        ? { ...item, pinned: nextPinned }
        : item))
      this.emitNotifications(this.inFlightItems)
    }
    else {
      this.emitNotifications(this.db.getNotifications())
    }
    return nextPinned
  }

  private persistUpdatedItem(updated: NotificationItem): void {
    const dbTarget = this.db.getNotifications().find(item => item.id === updated.id)
    if (dbTarget)
      this.db.upsertNotification(updated)

    if (this.inFlightItems !== null) {
      this.inFlightItems = this.inFlightItems.map(item => (item.id === updated.id
        ? updated
        : item))
      this.emitNotifications(this.inFlightItems)
    }
    else if (dbTarget) {
      this.emitNotifications(this.db.getNotifications())
    }
  }

  private removeRefreshedItem(id: string): void {
    if (this.syncing)
      this.syncRemovedIds.add(id)
    this.db.removeNotifications([id])

    if (this.inFlightItems !== null) {
      this.inFlightItems = this.inFlightItems.filter(item => item.id !== id)
      this.emitNotifications(this.inFlightItems)
    }
    else {
      this.emitNotifications(this.db.getNotifications())
    }
  }

  private async applyRefreshedItemRules(updatedItem: NotificationItem): Promise<void> {
    const settings = this.db.getSettings()
    const customRules = this.db.getCustomRules()
    const now = Date.now()
    const match = evaluateNotificationRules(updatedItem, settings, customRules, now)

    if (!match) {
      this.persistUpdatedItem({ ...updatedItem, dryRunMatch: undefined })
      return
    }

    if (settings.dryRun) {
      this.persistUpdatedItem({ ...updatedItem, dryRunMatch: match })
      return
    }

    const succeeded = await this.executeRuleAction(updatedItem.id, match.action)
    if (!succeeded) {
      this.persistUpdatedItem({ ...updatedItem, dryRunMatch: undefined })
      return
    }

    if (!this.getNotifications().some(item => item.id === updatedItem.id))
      return

    const nowIso = new Date(now).toISOString()
    this.db.addDismissedEntries([
      {
        id: `${updatedItem.id}:${now}`,
        notificationId: updatedItem.id,
        repoFullName: updatedItem.repoFullName,
        title: updatedItem.title,
        reason: updatedItem.reason,
        subjectKind: updatedItem.subjectKind,
        subjectNumber: updatedItem.subjectNumber,
        subjectUrl: updatedItem.subjectUrl,
        ruleId: match.ruleId,
        ruleName: match.ruleName,
        action: match.action,
        dismissedAt: nowIso,
        dryRun: false,
      },
    ])
    this.events.onDismissed(this.db.getDismissedLog())

    if (match.action === 'markRead') {
      if (this.syncing)
        this.syncReadAt.set(updatedItem.id, nowIso)
      this.persistUpdatedItem({
        ...updatedItem,
        unread: false,
        lastReadAt: nowIso,
        dryRunMatch: undefined,
      })
      return
    }

    this.removeRefreshedItem(updatedItem.id)
  }

  async refreshItem(id: string): Promise<void> {
    if (!this.gateway || this.refreshingIds.has(id))
      return

    const now = Date.now()
    const lastRefreshed = this.lastRefreshedAt.get(id)
    if (lastRefreshed !== undefined && now - lastRefreshed < ITEM_REFRESH_COOLDOWN_MS)
      return

    const target = this.getNotifications().find(item => item.id === id)
    if (!target)
      return

    const cacheKey = getEnrichmentCacheKey(target)
    if (!cacheKey)
      return

    this.refreshingIds.add(id)
    this.lastRefreshedAt.set(id, now)

    try {
      const fetched = await this.gateway.enrichThreads([target])
      const fresh = fetched.get(cacheKey)
      if (!fresh)
        return

      this.db.setEnrichment(cacheKey, fresh)
      if (this.syncing)
        this.syncRefreshedEnrichment.set(id, fresh)

      if (this.syncing && this.syncRemovedIds.has(id))
        return

      const latest = this.getNotifications().find(item => item.id === id)
      if (!latest)
        return

      const updatedItem: NotificationItem = {
        ...latest,
        pinned: this.db.getPinnedIds().has(id),
        enrichment: fresh,
        subjectUrl: fresh.canonicalUrl
          ? stripNotificationReferrer(fresh.canonicalUrl)
          : latest.subjectUrl,
      }
      await this.applyRefreshedItemRules(updatedItem)
    }
    catch {
      // Fail silently on transient network, rate-limit, or permission errors
    }
    finally {
      this.refreshingIds.delete(id)
    }
  }
}
