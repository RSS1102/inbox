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
import { DEFAULT_POLL_INTERVAL_MS, ENRICHMENT_TTL_MS } from '../shared/constants'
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

export class SyncService {
  private gateway: GitHubGateway | null = null
  private pollTimer: ReturnType<typeof setTimeout> | null = null
  private syncing = false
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

    this.syncing = true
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

    try {
      const pinnedIds = this.db.getPinnedIds()
      const listResult = await this.gateway.listAllNotifications({
        force,
        onPage: (itemsSoFar, page) => {
          this.emitStatus({
            progressPages: page,
            progressCount: itemsSoFar.length,
          })
          const { enriched } = attachCachedEnrichment(itemsSoFar, this.db, pinnedIds, Date.now())
          this.emitNotifications(enriched)
        },
      })

      nextPollAt = listResult.nextPollAt

      if (listResult.throttled) {
        this.emitStatus({
          syncing: false,
          enriching: false,
          nextPollAt,
        })
        return
      }

      const { enriched, needsFetch } = attachCachedEnrichment(listResult.items, this.db, pinnedIds, Date.now())
      await this.enrichMissingThreads(enriched, needsFetch)

      const { kept, dismissedEntries } = await this.applyAutoDismiss(
        enriched,
        this.db.getSettings(),
        this.db.getCustomRules(),
      )

      this.db.replaceNotifications(kept)
      if (dismissedEntries.length > 0) {
        this.db.addDismissedEntries(dismissedEntries)
        this.events.onDismissed(this.db.getDismissedLog())
      }

      const syncedAt = new Date().toISOString()
      this.db.setKv('last_synced_at', syncedAt)

      this.emitNotifications(kept)
      this.emitStatus({
        syncing: false,
        enriching: false,
        lastSyncedAt: syncedAt,
        nextPollAt,
        dismissedLastSync: dismissedEntries.length,
      })
    }
    catch (error) {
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
    const current = this.db.getNotifications().map((item) => {
      if (!settings.dryRun || !settings.autoDismissEnabled)
        return { ...item, dryRunMatch: undefined }
      const match = evaluateNotificationRules(item, settings, customRules, now)
      return { ...item, dryRunMatch: match ?? undefined }
    })
    this.db.replaceNotifications(current)
    this.emitNotifications(current)
  }

  async markRead(id: string): Promise<void> {
    const current = this.db.getNotifications()
    const target = current.find(item => item.id === id)
    if (target && target.unread) {
      const updated = {
        ...target,
        unread: false,
        lastReadAt: new Date().toISOString(),
      }
      this.db.upsertNotification(updated)
      this.emitNotifications(current.map(i => (i.id === id
        ? updated
        : i)))
    }
    if (this.gateway)
      await this.gateway.markRead(id)
  }

  async markDone(id: string): Promise<void> {
    await this.markManyDone([id])
  }

  async markManyDone(ids: string[]): Promise<void> {
    if (ids.length === 0)
      return
    const idSet = new Set(ids)
    const remaining = this.db.getNotifications().filter(item => !idSet.has(item.id))
    this.db.removeNotifications(ids)
    this.emitNotifications(remaining)

    if (this.gateway)
      await Promise.allSettled(ids.map(id => this.gateway!.markDone(id)))
  }

  async unsubscribe(id: string): Promise<void> {
    const remaining = this.db.getNotifications().filter(item => item.id !== id)
    this.db.removeNotifications([id])
    this.emitNotifications(remaining)

    if (this.gateway) {
      await this.gateway.unsubscribe(id)
      await this.gateway.markDone(id)
    }
  }

  togglePin(id: string): boolean {
    const pinnedIds = this.db.getPinnedIds()
    const nextPinned = !pinnedIds.has(id)
    this.db.setPinned(id, nextPinned)

    const current = this.db.getNotifications()
    const updated = current.map(item => (item.id === id
      ? { ...item, pinned: nextPinned }
      : item))
    this.db.replaceNotifications(updated)
    this.emitNotifications(updated)
    return nextPinned
  }
}
