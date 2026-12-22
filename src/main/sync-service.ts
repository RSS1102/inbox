// @env node
import type {
  DismissedEntry,
  NotificationItem,
  RuleAction,
  RuleMatch,
  SyncStatus,
  ThreadEnrichment,
} from '../shared/types'
import type { AppDatabase } from './database'
import type { GitHubGateway } from './github-client'
import {
  DEFAULT_POLL_INTERVAL_MS,
  ENRICHMENT_TTL_MS,
  GRAPHQL_BATCH_SIZE,
  ITEM_REFRESH_COOLDOWN_MS,
} from '../shared/constants'
import { sortNotificationsByDate } from '../shared/filter'
import { extractRateLimitResetAt, isRateLimitError } from '../shared/rate-limit'
import { evaluateNotificationRules, evaluateSupersededReleases } from '../shared/rules'
import { stripNotificationReferrer } from '../shared/url'
import { getEnrichmentCacheKey } from './github-client'

const ENRICHMENT_CONCURRENCY = 2
const AUTO_DISMISS_CONCURRENCY = 5
const SYNC_EMIT_THROTTLE_MS = 100

export interface SyncEvents {
  onNotifications: (items: NotificationItem[]) => void
  onDismissed: (entries: DismissedEntry[]) => void
  onSyncStatus: (status: SyncStatus) => void
  onUnreadCount: (count: number) => void
}

class AsyncWorkQueue {
  private readonly queue: Array<() => Promise<void>> = []
  private active = 0
  private cancelled = false
  private idleResolvers: Array<() => void> = []

  constructor(
    private readonly concurrency: number,
    private readonly onIdle?: () => void,
  ) {}

  get pendingCount(): number {
    return this.active + this.queue.length
  }

  enqueue(task: () => Promise<void>): void {
    if (this.cancelled)
      return
    this.queue.push(task)
    this.pump()
  }

  cancel(): void {
    this.cancelled = true
    this.queue.length = 0
    this.notifyIfIdle()
  }

  drain(): Promise<void> {
    if (this.active === 0 && (this.cancelled || this.queue.length === 0))
      return Promise.resolve()
    return new Promise((resolve) => {
      this.idleResolvers.push(resolve)
    })
  }

  private pump(): void {
    while (!this.cancelled && this.active < this.concurrency && this.queue.length > 0) {
      const task = this.queue.shift()!
      this.active++
      void task()
        .catch(() => {})
        .finally(() => {
          this.active--
          this.pump()
          this.notifyIfIdle()
        })
    }
  }

  private notifyIfIdle(): void {
    if (this.active === 0 && (this.cancelled || this.queue.length === 0)) {
      const resolvers = this.idleResolvers.splice(0)
      for (const resolve of resolvers)
        resolve()
      this.onIdle?.()
    }
  }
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

function mergeFreshEnrichment(
  items: Iterable<NotificationItem>,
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

function chunkItems<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size)
    chunks.push(items.slice(i, i + size))
  return chunks
}

function ruleMatchesEqual(a: RuleMatch | undefined, b: RuleMatch | undefined): boolean {
  if (a === b)
    return true
  if (!a || !b)
    return false
  return a.ruleId === b.ruleId && a.ruleName === b.ruleName && a.action === b.action
}

function createDismissedEntry(
  item: NotificationItem,
  match: RuleMatch,
  now: number,
  nowIso: string,
): DismissedEntry {
  return {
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
  }
}

interface SyncPipelineHost {
  readonly db: AppDatabase
  readonly gateway: GitHubGateway
  readonly syncRemovedIds: Set<string>
  readonly syncReadAt: Map<string, string>
  applyLocalSyncMutations: (items: NotificationItem[]) => NotificationItem[]
  applySingleLocalMutation: (item: NotificationItem, pinnedIds: ReadonlySet<string>) => NotificationItem
  executeRuleAction: (id: string, action: RuleAction) => Promise<boolean>
  setInFlightItems: (items: NotificationItem[]) => void
  emitNotifications: (items: NotificationItem[]) => void
  emitDismissed: (entries: DismissedEntry[]) => void
  emitStatus: (patch: Partial<SyncStatus>) => void
  onRateLimitError: (error: unknown) => Promise<void>
}

class SyncPipeline {
  readonly fetchedById = new Map<string, NotificationItem>()
  private readonly seenIds = new Set<string>()
  private readonly enqueuedDismissIds = new Set<string>()
  private listFinished = false
  private readonly enrichmentQueue: AsyncWorkQueue
  private readonly dismissQueue: AsyncWorkQueue
  private readonly pendingRemovedIds: string[] = []
  private readonly pendingDismissedEntries: DismissedEntry[] = []
  private readonly pendingReadItems: NotificationItem[] = []
  private dismissedTotal = 0
  private dirtyNotifications = false
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private lastFlushAt = 0

  constructor(
    private readonly host: SyncPipelineHost,
    private readonly cachedItems: NotificationItem[],
  ) {
    const onIdle = (): void => {
      if (!this.hasPendingWork())
        this.flush()
    }
    this.enrichmentQueue = new AsyncWorkQueue(ENRICHMENT_CONCURRENCY, onIdle)
    this.dismissQueue = new AsyncWorkQueue(AUTO_DISMISS_CONCURRENCY, onIdle)
  }

  get dismissedCount(): number {
    return this.dismissedTotal
  }

  hasPendingWork(): boolean {
    return this.enrichmentQueue.pendingCount > 0 || this.dismissQueue.pendingCount > 0
  }

  markListFinished(): void {
    this.listFinished = true
  }

  buildVisibleItems(): NotificationItem[] {
    const fetched = Array.from(this.fetchedById.values())
    const combined = this.listFinished
      ? fetched
      : mergePageWithCached(fetched, this.cachedItems)
    return sortNotificationsByDate(this.host.applyLocalSyncMutations(combined))
  }

  private canSkipEnrichmentForRemoval(item: NotificationItem, now: number): boolean {
    const { match, dryRun } = this.evaluateItem(item, true, now)
    return !dryRun && Boolean(match && (match.action === 'markDone' || match.action === 'unsubscribe'))
  }

  private computeSupersededReleases(pinnedIds: ReadonlySet<string>): Map<string, RuleMatch> {
    const settings = this.host.db.getSettings()
    if (!settings.autoDismissEnabled || !settings.presets.olderReleases)
      return new Map()

    const releases: NotificationItem[] = []
    for (const candidate of this.fetchedById.values()) {
      if (candidate.subjectKind !== 'release' || this.host.syncRemovedIds.has(candidate.id))
        continue
      releases.push(this.host.applySingleLocalMutation(candidate, pinnedIds))
    }
    return evaluateSupersededReleases(releases, settings)
  }

  private reEvaluateExistingReleases(
    newIds: ReadonlySet<string>,
    supersededReleases: ReadonlyMap<string, RuleMatch>,
  ): void {
    for (const existing of this.fetchedById.values()) {
      if (existing.subjectKind !== 'release' || newIds.has(existing.id) || this.host.syncRemovedIds.has(existing.id))
        continue
      this.evaluateAndEnqueueItem(existing, false, supersededReleases)
    }
  }

  private dispatchIngestedItems(
    readyForRules: Array<{ item: NotificationItem, skippedEnrichment: boolean }>,
    toEnrich: NotificationItem[],
    newIds: ReadonlySet<string>,
    hasNewRelease: boolean,
    pinnedIds: ReadonlySet<string>,
  ): void {
    const supersededReleases = hasNewRelease
      ? this.computeSupersededReleases(pinnedIds)
      : undefined
    for (const entry of readyForRules)
      this.evaluateAndEnqueueItem(entry.item, entry.skippedEnrichment, supersededReleases)
    if (supersededReleases)
      this.reEvaluateExistingReleases(newIds, supersededReleases)
    if (toEnrich.length > 0)
      this.enqueueEnrichment(toEnrich)
  }

  ingest(rawItems: NotificationItem[], emitImmediately: boolean): void {
    const now = Date.now()
    const pinnedIds = this.host.db.getPinnedIds()
    const readyForRules: Array<{ item: NotificationItem, skippedEnrichment: boolean }> = []
    const toEnrich: NotificationItem[] = []
    const newIds = new Set<string>()
    let hasNewRelease = false

    for (const rawItem of rawItems) {
      if (this.seenIds.has(rawItem.id))
        continue
      this.seenIds.add(rawItem.id)
      if (this.host.syncRemovedIds.has(rawItem.id))
        continue

      const { item, needsFetch } = hydrateItemEnrichment(rawItem, this.host.db, pinnedIds, now)
      this.fetchedById.set(item.id, item)
      newIds.add(item.id)
      if (item.subjectKind === 'release')
        hasNewRelease = true

      if (!needsFetch)
        readyForRules.push({ item, skippedEnrichment: false })
      else if (this.canSkipEnrichmentForRemoval(item, now))
        readyForRules.push({ item, skippedEnrichment: true })
      else
        toEnrich.push(item)
    }

    if (emitImmediately) {
      this.dirtyNotifications = false
      const visible = this.buildVisibleItems()
      this.host.setInFlightItems(visible)
      this.host.emitNotifications(visible)
    }

    this.dispatchIngestedItems(readyForRules, toEnrich, newIds, hasNewRelease, pinnedIds)
  }

  async autoDismissCached(): Promise<void> {
    if (this.cachedItems.length === 0)
      return

    const now = Date.now()
    const pinnedIds = this.host.db.getPinnedIds()
    this.listFinished = true
    const ready: Array<{ item: NotificationItem, skippedEnrichment: boolean }> = []
    let hasRelease = false

    for (const rawItem of this.cachedItems) {
      if (this.seenIds.has(rawItem.id) || this.host.syncRemovedIds.has(rawItem.id))
        continue
      this.seenIds.add(rawItem.id)
      const { item, needsFetch } = hydrateItemEnrichment(rawItem, this.host.db, pinnedIds, now)
      const hasFreshInline = Boolean(
        rawItem.enrichment
        && rawItem.enrichment.updatedAt === rawItem.updatedAt
        && now - rawItem.enrichment.fetchedAt < ENRICHMENT_TTL_MS,
      )
      this.fetchedById.set(item.id, item)
      if (item.subjectKind === 'release')
        hasRelease = true
      ready.push({ item, skippedEnrichment: needsFetch && !hasFreshInline })
    }

    const supersededReleases = hasRelease
      ? this.computeSupersededReleases(pinnedIds)
      : undefined
    for (const entry of ready)
      this.evaluateAndEnqueueItem(entry.item, entry.skippedEnrichment, supersededReleases)

    if (this.hasPendingWork())
      await this.drainAll()
    this.flush()
  }

  private enqueueEnrichment(items: NotificationItem[]): void {
    for (const chunk of chunkItems(items, GRAPHQL_BATCH_SIZE))
      this.enrichmentQueue.enqueue(() => this.runEnrichmentChunk(chunk))
  }

  private collectPendingForFetch(
    chunk: NotificationItem[],
    now: number,
  ): { activeChunk: NotificationItem[], toFetch: NotificationItem[] } {
    const pinnedIds = this.host.db.getPinnedIds()
    const activeChunk: NotificationItem[] = []
    const toFetch: NotificationItem[] = []

    for (const item of chunk) {
      const current = this.fetchedById.get(item.id)
      if (!current || this.host.syncRemovedIds.has(item.id))
        continue
      activeChunk.push(current)

      const hydrated = hydrateItemEnrichment(current, this.host.db, pinnedIds, now)
      if (hydrated.needsFetch) {
        toFetch.push(current)
      }
      else if (hydrated.item.enrichment) {
        current.enrichment = hydrated.item.enrichment
        current.subjectUrl = hydrated.item.subjectUrl
        this.dirtyNotifications = true
      }
    }

    return { activeChunk, toFetch }
  }

  private async fetchAndStoreEnrichment(toFetch: NotificationItem[]): Promise<void> {
    let fetched: Map<string, ThreadEnrichment>
    try {
      fetched = await this.host.gateway.enrichThreads(toFetch)
    }
    catch (error) {
      if (isRateLimitError(error)) {
        this.enrichmentQueue.cancel()
        await this.host.onRateLimitError(error)
      }
      return
    }
    for (const [cacheKey, enrichment] of fetched.entries())
      this.host.db.setEnrichment(cacheKey, enrichment)
    if (fetched.size > 0) {
      mergeFreshEnrichment(this.fetchedById.values(), fetched)
      this.dirtyNotifications = true
    }
  }

  private async runEnrichmentChunk(chunk: NotificationItem[]): Promise<void> {
    const { activeChunk, toFetch } = this.collectPendingForFetch(chunk, Date.now())
    if (toFetch.length > 0)
      await this.fetchAndStoreEnrichment(toFetch)

    for (const item of activeChunk) {
      const latest = this.fetchedById.get(item.id)
      if (latest)
        this.evaluateAndEnqueueItem(latest, false)
    }

    if (this.dirtyNotifications)
      this.scheduleFlush()
  }

  private evaluateItem(
    item: NotificationItem,
    skippedEnrichment: boolean,
    now: number,
    supersededReleases?: ReadonlyMap<string, RuleMatch>,
  ): { match: RuleMatch | null, dryRun: boolean } {
    const pinnedIds = this.host.db.getPinnedIds()
    const current = this.host.applySingleLocalMutation(item, pinnedIds)
    const settings = this.host.db.getSettings()
    const customRules = this.host.db.getCustomRules()
    const evalTarget = skippedEnrichment
      ? { ...current, enrichment: undefined }
      : current
    let match = evaluateNotificationRules(evalTarget, settings, customRules, now)
    if (!match && current.subjectKind === 'release') {
      const releaseMatches = supersededReleases ?? this.computeSupersededReleases(pinnedIds)
      match = releaseMatches.get(current.id) ?? null
    }
    return {
      match,
      dryRun: settings.dryRun,
    }
  }

  private applyNonDismissOutcome(
    item: NotificationItem,
    match: RuleMatch | null,
    dryRun: boolean,
    requeueEnrichment: boolean,
  ): void {
    const nextDryRunMatch = dryRun
      ? (match ?? undefined)
      : undefined
    if (!ruleMatchesEqual(item.dryRunMatch, nextDryRunMatch)) {
      item.dryRunMatch = nextDryRunMatch
      this.dirtyNotifications = true
      this.scheduleFlush()
    }
    if (requeueEnrichment)
      this.enqueueEnrichment([item])
  }

  private evaluateAndEnqueueItem(
    item: NotificationItem,
    skippedEnrichment: boolean,
    supersededReleases?: ReadonlyMap<string, RuleMatch>,
  ): void {
    if (this.host.syncRemovedIds.has(item.id))
      return

    const { match, dryRun } = this.evaluateItem(item, skippedEnrichment, Date.now(), supersededReleases)
    if (!match || dryRun) {
      this.applyNonDismissOutcome(item, match, dryRun, false)
      return
    }

    if (this.enqueuedDismissIds.has(item.id))
      return
    this.enqueuedDismissIds.add(item.id)
    this.dismissQueue.enqueue(() => this.runAutoDismiss(item.id, skippedEnrichment))
  }

  private async runAutoDismiss(itemId: string, skippedEnrichment: boolean): Promise<void> {
    try {
      const latest = this.fetchedById.get(itemId)
      if (!latest || this.host.syncRemovedIds.has(itemId))
        return

      const now = Date.now()
      const { match, dryRun } = this.evaluateItem(latest, skippedEnrichment, now)
      if (!match || dryRun) {
        this.applyNonDismissOutcome(latest, match, dryRun, skippedEnrichment)
        return
      }

      const succeeded = await this.host.executeRuleAction(itemId, match.action)
      if (!succeeded) {
        if (skippedEnrichment && !this.host.syncRemovedIds.has(itemId))
          this.enqueueEnrichment([latest])
        return
      }

      if (this.host.syncRemovedIds.has(itemId))
        return

      const nowIso = new Date(now).toISOString()
      this.dismissedTotal++
      this.pendingDismissedEntries.push(createDismissedEntry(latest, match, now, nowIso))

      if (match.action === 'markRead') {
        this.host.syncReadAt.set(itemId, nowIso)
        latest.unread = false
        latest.lastReadAt = nowIso
        latest.dryRunMatch = undefined
        this.pendingReadItems.push({ ...latest })
      }
      else {
        this.host.syncRemovedIds.add(itemId)
        this.fetchedById.delete(itemId)
        this.pendingRemovedIds.push(itemId)
      }

      this.dirtyNotifications = true
      this.scheduleFlush()
    }
    finally {
      this.enqueuedDismissIds.delete(itemId)
    }
  }

  private scheduleFlush(): void {
    const elapsed = Date.now() - this.lastFlushAt
    if (!this.hasPendingWork() || elapsed >= SYNC_EMIT_THROTTLE_MS) {
      this.flush()
      return
    }
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flush()
      }, Math.max(0, SYNC_EMIT_THROTTLE_MS - elapsed))
    }
  }

  flush(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer)
      this.flushTimer = null
    }
    const hasPending = this.dirtyNotifications
      || this.pendingRemovedIds.length > 0
      || this.pendingReadItems.length > 0
      || this.pendingDismissedEntries.length > 0
    if (!hasPending)
      return

    this.lastFlushAt = Date.now()

    if (this.pendingRemovedIds.length > 0) {
      const ids = this.pendingRemovedIds.splice(0)
      this.host.db.removeNotifications(ids)
    }
    if (this.pendingReadItems.length > 0) {
      const readItems = this.pendingReadItems.splice(0)
      const existingIds = new Set(this.host.db.getNotifications().map(i => i.id))
      for (const item of readItems) {
        if (existingIds.has(item.id))
          this.host.db.upsertNotification(item)
      }
    }
    if (this.pendingDismissedEntries.length > 0) {
      const entries = this.pendingDismissedEntries.splice(0)
      this.host.db.addDismissedEntries(entries)
      this.host.emitDismissed(this.host.db.getDismissedLog())
      this.host.emitStatus({ dismissedLastSync: this.dismissedTotal })
    }
    if (this.dirtyNotifications) {
      this.dirtyNotifications = false
      const visible = this.buildVisibleItems()
      this.host.setInFlightItems(visible)
      this.host.emitNotifications(visible)
    }
  }

  cancel(): void {
    this.enqueuedDismissIds.clear()
    this.enrichmentQueue.cancel()
    this.dismissQueue.cancel()
  }

  async drainAll(): Promise<void> {
    while (this.hasPendingWork()) {
      await this.enrichmentQueue.drain()
      await this.dismissQueue.drain()
    }
  }

  dispose(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer)
      this.flushTimer = null
    }
  }
}

export class SyncService {
  private gateway: GitHubGateway | null = null
  private pollTimer: ReturnType<typeof setTimeout> | null = null
  private syncing = false
  private inFlightItems: NotificationItem[] | null = null
  private syncItemsById: Map<string, NotificationItem> | null = null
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

  private applySingleLocalMutation(item: NotificationItem, pinnedIds: ReadonlySet<string>): NotificationItem {
    const readAt = this.syncReadAt.get(item.id)
    const refreshed = this.syncRefreshedEnrichment.get(item.id)
    return {
      ...item,
      pinned: pinnedIds.has(item.id),
      unread: readAt ? false : item.unread,
      lastReadAt: readAt ?? item.lastReadAt,
      enrichment: refreshed ?? item.enrichment,
      subjectUrl: refreshed?.canonicalUrl
        ? stripNotificationReferrer(refreshed.canonicalUrl)
        : item.subjectUrl,
    }
  }

  private applyLocalSyncMutations(items: NotificationItem[]): NotificationItem[] {
    const pinnedIds = this.db.getPinnedIds()
    const next: NotificationItem[] = []
    for (const item of items) {
      if (this.syncRemovedIds.has(item.id))
        continue
      next.push(this.applySingleLocalMutation(item, pinnedIds))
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

  private async buildErrorStatusPatch(
    gateway: GitHubGateway,
    error: unknown,
  ): Promise<Pick<SyncStatus, 'error' | 'rateLimitResetAt'>> {
    const message = error instanceof Error
      ? error.message
      : String(error)
    if (!isRateLimitError(error)) {
      return {
        error: message,
        rateLimitResetAt: null,
      }
    }
    const directResetAt = extractRateLimitResetAt(error)
    const resetAt = directResetAt ?? await gateway.resolveRateLimitResetAt?.(error).catch(() => undefined)
    return {
      error: message,
      rateLimitResetAt: resetAt ?? null,
    }
  }

  private createPipeline(gateway: GitHubGateway, cachedItems: NotificationItem[]): SyncPipeline {
    return new SyncPipeline({
      db: this.db,
      gateway,
      syncRemovedIds: this.syncRemovedIds,
      syncReadAt: this.syncReadAt,
      applyLocalSyncMutations: items => this.applyLocalSyncMutations(items),
      applySingleLocalMutation: (item, pinnedIds) => this.applySingleLocalMutation(item, pinnedIds),
      executeRuleAction: (id, action) => this.executeRuleAction(id, action),
      setInFlightItems: (items) => {
        this.inFlightItems = items
      },
      emitNotifications: items => this.emitNotifications(items),
      emitDismissed: entries => this.events.onDismissed(entries),
      emitStatus: patch => this.emitStatus(patch),
      onRateLimitError: async (error) => {
        const errorPatch = await this.buildErrorStatusPatch(gateway, error)
        this.emitStatus(errorPatch)
      },
    }, cachedItems)
  }

  async sync(force = false): Promise<void> {
    const gateway = this.gateway
    if (!gateway || this.syncing)
      return

    const cachedItems = this.db.getNotifications()
    this.syncing = true
    this.syncRemovedIds.clear()
    this.syncReadAt.clear()
    this.syncRefreshedEnrichment.clear()
    this.inFlightItems = sortNotificationsByDate(cachedItems)
    const pipeline = this.createPipeline(gateway, cachedItems)
    this.syncItemsById = pipeline.fetchedById
    this.stopPolling()
    this.emitStatus({
      syncing: true,
      enriching: false,
      progressPages: 0,
      progressCount: 0,
      error: undefined,
      rateLimitResetAt: null,
      dismissedLastSync: 0,
    })

    let nextPollAt: string | undefined
    let receivedAnyPage = false

    try {
      const listResult = await gateway.listAllNotifications({
        force,
        onPage: (itemsSoFar, page) => {
          receivedAnyPage = true
          this.emitStatus({
            progressPages: page,
            progressCount: itemsSoFar.length,
          })
          pipeline.ingest(itemsSoFar, true)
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

      if (listResult.notModified) {
        await pipeline.autoDismissCached()
        this.inFlightItems = null
        this.emitStatus({
          syncing: false,
          enriching: false,
          nextPollAt,
          dismissedLastSync: pipeline.dismissedCount,
        })
        return
      }

      pipeline.markListFinished()
      pipeline.ingest(listResult.items, false)

      if (pipeline.hasPendingWork()) {
        const preDrain = pipeline.buildVisibleItems()
        this.inFlightItems = preDrain
        this.db.replaceNotifications(preDrain)
        this.emitNotifications(preDrain)
        this.emitStatus({ enriching: true })
        await pipeline.drainAll()
      }

      pipeline.flush()
      const finalKept = pipeline.buildVisibleItems()
      this.db.replaceNotifications(finalKept)
      this.inFlightItems = null

      const syncedAt = new Date().toISOString()
      this.db.setKv('last_synced_at', syncedAt)

      this.emitNotifications(finalKept)
      this.emitStatus({
        syncing: false,
        enriching: false,
        lastSyncedAt: syncedAt,
        nextPollAt,
        dismissedLastSync: pipeline.dismissedCount,
      })
    }
    catch (error) {
      pipeline.cancel()
      await pipeline.drainAll()
      pipeline.flush()
      if (receivedAnyPage && this.inFlightItems)
        this.db.replaceNotifications(this.applyLocalSyncMutations(this.inFlightItems))
      const errorPatch = await this.buildErrorStatusPatch(gateway, error)
      this.emitStatus({
        syncing: false,
        enriching: false,
        ...errorPatch,
      })
    }
    finally {
      pipeline.dispose()
      this.syncing = false
      this.syncItemsById = null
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

  reEvaluateDryRunBadges(): void {
    const settings = this.db.getSettings()
    const customRules = this.db.getCustomRules()
    const now = Date.now()
    const evaluateCollection = (items: NotificationItem[]): NotificationItem[] => {
      if (!settings.dryRun || !settings.autoDismissEnabled)
        return items.map(item => ({ ...item, dryRunMatch: undefined }))
      const supersededReleases = evaluateSupersededReleases(items, settings)
      return items.map((item) => {
        const match = evaluateNotificationRules(item, settings, customRules, now)
          ?? supersededReleases.get(item.id)
          ?? null
        return { ...item, dryRunMatch: match ?? undefined }
      })
    }

    if (this.syncItemsById) {
      const evaluated = evaluateCollection(Array.from(this.syncItemsById.values()))
      for (const item of evaluated)
        this.syncItemsById.set(item.id, item)
    }
    const source = this.inFlightItems ?? this.db.getNotifications()
    const current = evaluateCollection(source)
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
    if (this.syncItemsById?.has(updated.id))
      this.syncItemsById.set(updated.id, updated)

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
    this.syncItemsById?.delete(id)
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
    if (this.syncing && this.syncRemovedIds.has(updatedItem.id))
      return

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

    if ((this.syncing && this.syncRemovedIds.has(updatedItem.id)) || !this.getNotifications().some(item => item.id === updatedItem.id))
      return

    const nowIso = new Date(now).toISOString()
    this.db.addDismissedEntries([
      createDismissedEntry(updatedItem, match, now, nowIso),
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
    if (this.syncing && this.syncRemovedIds.has(id))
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
