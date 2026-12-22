import type { NotificationItem, ThreadEnrichment } from '../shared/types'
import type { GitHubGateway } from './github-client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppDatabase } from './database'
import { getEnrichmentCacheKey } from './github-client'
import { SyncService } from './sync-service'

const openDbs: AppDatabase[] = []

function makeDb(): AppDatabase {
  const db = new AppDatabase(':memory:')
  openDbs.push(db)
  return db
}

afterEach(() => {
  while (openDbs.length > 0)
    openDbs.pop()!.close()
})

describe('syncService', () => {
  it('enriches threads, auto-dismisses matching noise, respects pins, and logs dismissed entries', async () => {
    const db = makeDb()
    const noiseItem: NotificationItem = {
      id: 'noise-1',
      repoOwner: 'antfu',
      repoName: 'unocss',
      repoFullName: 'antfu/unocss',
      title: 'Merged PR',
      reason: 'subscribed',
      unread: true,
      subjectKind: 'pull_request',
      subjectNumber: 10,
      subjectUrl: 'https://github.com/antfu/unocss/pull/10',
      updatedAt: '2026-12-22T10:00:00.000Z',
      pinned: false,
    }
    const pinnedNoise: NotificationItem = {
      ...noiseItem,
      id: 'pinned-1',
      subjectNumber: 11,
      subjectUrl: 'https://github.com/antfu/unocss/pull/11',
    }
    const mentionItem: NotificationItem = {
      ...noiseItem,
      id: 'keep-1',
      reason: 'mention',
      subjectNumber: 12,
      subjectUrl: 'https://github.com/antfu/unocss/pull/12',
    }

    db.setPinned('pinned-1', true)

    const markDone = vi.fn().mockResolvedValue(undefined)
    const gateway: GitHubGateway = {
      getViewer: vi.fn().mockResolvedValue({ login: 'antfu' }),
      listAllNotifications: vi.fn().mockResolvedValue({
        items: [noiseItem, pinnedNoise, mentionItem],
        throttled: false,
      }),
      enrichThreads: vi.fn().mockImplementation(async (targets: NotificationItem[]) => {
        const map = new Map<string, ThreadEnrichment>()
        for (const t of targets) {
          const key = getEnrichmentCacheKey(t)!
          map.set(key, {
            state: t.id === 'keep-1'
              ? 'open'
              : 'merged',
            participants: [],
            fetchedAt: Date.now(),
            updatedAt: t.updatedAt,
          })
        }
        return map
      }),
      markRead: vi.fn().mockResolvedValue(undefined),
      markDone,
      unsubscribe: vi.fn().mockResolvedValue(undefined),
    }

    const onNotifications = vi.fn()
    const onDismissed = vi.fn()
    const onUnreadCount = vi.fn()

    const service = new SyncService(db, {
      onNotifications,
      onDismissed,
      onSyncStatus: vi.fn(),
      onUnreadCount,
    })
    service.setGateway(gateway)

    await service.sync(true)
    service.stopPolling()

    expect(markDone).toHaveBeenCalledTimes(1)
    expect(markDone).toHaveBeenCalledWith('noise-1')
    expect(db.getNotifications().map(i => i.id).sort()).toEqual(['keep-1', 'pinned-1'])
    expect(db.getDismissedLog()).toHaveLength(1)
    expect(db.getDismissedLog()[0]?.ruleId).toBe('preset:closed-or-merged')
    expect(onUnreadCount).toHaveBeenLastCalledWith(2)
  })

  it('keeps items and attaches dryRunMatch when dryRun is enabled', async () => {
    const db = makeDb()
    db.saveSettings({
      ...db.getSettings(),
      dryRun: true,
    })

    const botPr: NotificationItem = {
      id: 'bot-1',
      repoOwner: 'antfu',
      repoName: 'unocss',
      repoFullName: 'antfu/unocss',
      title: 'chore(deps): update dependency vite to v8',
      reason: 'subscribed',
      unread: true,
      subjectKind: 'pull_request',
      subjectNumber: 99,
      subjectUrl: 'https://github.com/antfu/unocss/pull/99',
      updatedAt: '2026-12-22T10:00:00.000Z',
      pinned: false,
    }

    const markDone = vi.fn().mockResolvedValue(undefined)
    const gateway: GitHubGateway = {
      getViewer: vi.fn().mockResolvedValue({ login: 'antfu' }),
      listAllNotifications: vi.fn().mockResolvedValue({
        items: [botPr],
        throttled: false,
      }),
      enrichThreads: vi.fn().mockResolvedValue(new Map()),
      markRead: vi.fn().mockResolvedValue(undefined),
      markDone,
      unsubscribe: vi.fn().mockResolvedValue(undefined),
    }

    const service = new SyncService(db, {
      onNotifications: vi.fn(),
      onDismissed: vi.fn(),
      onSyncStatus: vi.fn(),
      onUnreadCount: vi.fn(),
    })
    service.setGateway(gateway)

    await service.sync(true)
    service.stopPolling()

    expect(markDone).not.toHaveBeenCalled()
    expect(db.getNotifications()[0]?.dryRunMatch?.ruleId).toBe('preset:dependency-bots')
  })

  it('preserves streamed notifications when actions run during initial sync pagination and enrichment', async () => {
    const db = makeDb()
    const items: NotificationItem[] = [
      {
        id: 'n1',
        repoOwner: 'antfu',
        repoName: 'unocss',
        repoFullName: 'antfu/unocss',
        title: 'First notification',
        reason: 'mention',
        unread: true,
        subjectKind: 'pull_request',
        subjectNumber: 1,
        subjectUrl: 'https://github.com/antfu/unocss/pull/1',
        updatedAt: '2026-12-22T12:00:00.000Z',
        pinned: false,
      },
      {
        id: 'n2',
        repoOwner: 'antfu',
        repoName: 'unocss',
        repoFullName: 'antfu/unocss',
        title: 'Second notification',
        reason: 'subscribed',
        unread: true,
        subjectKind: 'pull_request',
        subjectNumber: 2,
        subjectUrl: 'https://github.com/antfu/unocss/pull/2',
        updatedAt: '2026-12-22T11:00:00.000Z',
        pinned: false,
      },
      {
        id: 'n3',
        repoOwner: 'antfu',
        repoName: 'unocss',
        repoFullName: 'antfu/unocss',
        title: 'Third notification',
        reason: 'mention',
        unread: true,
        subjectKind: 'issue',
        subjectNumber: 3,
        subjectUrl: 'https://github.com/antfu/unocss/issues/3',
        updatedAt: '2026-12-22T10:00:00.000Z',
        pinned: false,
      },
      {
        id: 'n4',
        repoOwner: 'antfu',
        repoName: 'unocss',
        repoFullName: 'antfu/unocss',
        title: 'Fourth notification',
        reason: 'mention',
        unread: true,
        subjectKind: 'issue',
        subjectNumber: 4,
        subjectUrl: 'https://github.com/antfu/unocss/issues/4',
        updatedAt: '2026-12-22T09:00:00.000Z',
        pinned: false,
      },
    ]

    let resolvePage2!: () => void
    const page2Gate = new Promise<void>((resolve) => {
      resolvePage2 = resolve
    })
    let resolveEnrich!: () => void
    const enrichGate = new Promise<void>((resolve) => {
      resolveEnrich = resolve
    })
    let enrichStarted!: () => void
    const enrichStartedPromise = new Promise<void>((resolve) => {
      enrichStarted = resolve
    })

    const markDone = vi.fn().mockResolvedValue(undefined)
    const gateway: GitHubGateway = {
      getViewer: vi.fn().mockResolvedValue({ login: 'antfu' }),
      listAllNotifications: vi.fn().mockImplementation(async (options) => {
        options?.onPage?.(items.slice(0, 3), 1)
        await page2Gate
        options?.onPage?.(items, 2)
        return { items, throttled: false }
      }),
      enrichThreads: vi.fn().mockImplementation(async (targets: NotificationItem[]) => {
        enrichStarted()
        await enrichGate
        const map = new Map<string, ThreadEnrichment>()
        for (const t of targets) {
          const key = getEnrichmentCacheKey(t)!
          map.set(key, {
            state: t.id === 'n2'
              ? 'merged'
              : 'open',
            participants: [],
            fetchedAt: Date.now(),
            updatedAt: t.updatedAt,
          })
        }
        return map
      }),
      markRead: vi.fn().mockResolvedValue(undefined),
      markDone,
      unsubscribe: vi.fn().mockResolvedValue(undefined),
    }

    let latestEmitted: NotificationItem[] = []
    const service = new SyncService(db, {
      onNotifications: (emitted) => {
        latestEmitted = emitted
      },
      onDismissed: vi.fn(),
      onSyncStatus: vi.fn(),
      onUnreadCount: vi.fn(),
    })
    service.setGateway(gateway)

    const syncPromise = service.sync(true)
    await Promise.resolve()

    // While DB is still empty after page 1, user actions MUST NOT wipe the streamed list
    expect(latestEmitted.map(i => i.id)).toEqual(['n1', 'n2', 'n3'])
    await service.markDone('n1')
    expect(latestEmitted.map(i => i.id)).toEqual(['n2', 'n3'])
    expect(service.getNotifications().map(i => i.id)).toEqual(['n2', 'n3'])

    service.reEvaluateDryRunBadges()
    expect(latestEmitted.map(i => i.id)).toEqual(['n2', 'n3'])

    // Advance to page 2 and enter enrichment phase
    resolvePage2()
    await enrichStartedPromise

    // Pin n2 (which will enrich as merged+subscribed), mark n3 read, and unsubscribe n4 during enrichment
    expect(service.togglePin('n2')).toBe(true)
    await service.markRead('n3')
    await service.unsubscribe('n4')
    expect(latestEmitted.map(i => i.id)).toEqual(['n2', 'n3'])

    resolveEnrich()
    await syncPromise
    service.stopPolling()

    // n1 & n4 must stay gone; n2 must stay pinned & protected from auto-dismiss; n3 must stay read
    expect(latestEmitted.map(i => i.id)).toEqual(['n2', 'n3'])
    expect(db.getNotifications().map(i => i.id)).toEqual(['n2', 'n3'])
    expect(db.getNotifications().find(i => i.id === 'n2')?.pinned).toBe(true)
    expect(db.getNotifications().find(i => i.id === 'n3')?.unread).toBe(false)
    // Auto-dismiss should NOT have dismissed pinned n2
    expect(db.getDismissedLog()).toHaveLength(0)
  })

  it('keeps cached notifications visible during multi-page sync and when response is notModified', async () => {
    const db = makeDb()
    const itemA: NotificationItem = {
      id: 'a',
      repoOwner: 'antfu',
      repoName: 'unocss',
      repoFullName: 'antfu/unocss',
      title: 'Page 1 item',
      reason: 'mention',
      unread: true,
      subjectKind: 'issue',
      subjectNumber: 1,
      subjectUrl: 'https://github.com/antfu/unocss/issues/1',
      updatedAt: '2026-12-22T12:00:00.000Z',
      pinned: false,
    }
    const itemB: NotificationItem = {
      ...itemA,
      id: 'b',
      title: 'Page 2 item',
      subjectNumber: 2,
      subjectUrl: 'https://github.com/antfu/unocss/issues/2',
      updatedAt: '2026-12-22T11:00:00.000Z',
    }
    db.replaceNotifications([itemA, itemB])

    const snapshots: string[][] = []
    let mode: 'paged' | 'notModified' = 'paged'
    const gateway: GitHubGateway = {
      getViewer: vi.fn().mockResolvedValue({ login: 'antfu' }),
      listAllNotifications: vi.fn().mockImplementation(async (options) => {
        if (mode === 'notModified') {
          return { items: [], throttled: false, notModified: true }
        }
        options?.onPage?.([itemA], 1)
        options?.onPage?.([itemA, itemB], 2)
        return {
          items: [itemA, itemB],
          throttled: false,
        }
      }),
      enrichThreads: vi.fn().mockResolvedValue(new Map()),
      markRead: vi.fn().mockResolvedValue(undefined),
      markDone: vi.fn().mockResolvedValue(undefined),
      unsubscribe: vi.fn().mockResolvedValue(undefined),
    }

    const service = new SyncService(db, {
      onNotifications: items => snapshots.push(items.map(i => i.id)),
      onDismissed: vi.fn(),
      onSyncStatus: vi.fn(),
      onUnreadCount: vi.fn(),
    })
    service.setGateway(gateway)

    await service.sync(true)
    // Page 1 must NOT temporarily truncate cached item 'b'
    expect(snapshots.every(ids => ids.includes('a') && ids.includes('b'))).toBe(true)

    mode = 'notModified'
    await service.sync(false)
    service.stopPolling()

    expect(db.getNotifications().map(i => i.id)).toEqual(['a', 'b'])
  })

  it('refreshes an open PR that became merged, auto-dismisses it, and respects pinned and dryRun settings', async () => {
    const db = makeDb()
    const baseItem: NotificationItem = {
      id: 'pr-10',
      repoOwner: 'antfu',
      repoName: 'unocss',
      repoFullName: 'antfu/unocss',
      title: 'Feature PR',
      reason: 'mention',
      unread: false,
      subjectKind: 'pull_request',
      subjectNumber: 10,
      subjectUrl: 'https://github.com/antfu/unocss/pull/10',
      updatedAt: '2026-12-22T10:00:00.000Z',
      pinned: false,
      enrichment: {
        state: 'open',
        participants: [],
        fetchedAt: Date.now(),
        updatedAt: '2026-12-22T10:00:00.000Z',
      },
    }
    const pinnedItem: NotificationItem = {
      ...baseItem,
      id: 'pr-11',
      subjectNumber: 11,
      subjectUrl: 'https://github.com/antfu/unocss/pull/11',
      pinned: true,
    }
    db.setPinned('pr-11', true)
    db.replaceNotifications([baseItem, pinnedItem])
    // Seed stale 'open' cache in SQLite to verify refreshItem bypasses cache
    db.setEnrichment(getEnrichmentCacheKey(baseItem)!, baseItem.enrichment!)
    db.setEnrichment(getEnrichmentCacheKey(pinnedItem)!, pinnedItem.enrichment!)

    const markDone = vi.fn().mockResolvedValue(undefined)
    const enrichThreads = vi.fn().mockImplementation(async (targets: NotificationItem[]) => {
      const map = new Map<string, ThreadEnrichment>()
      for (const t of targets) {
        map.set(getEnrichmentCacheKey(t)!, {
          state: 'merged',
          participants: [],
          fetchedAt: Date.now(),
          updatedAt: t.updatedAt,
        })
      }
      return map
    })
    const gateway: GitHubGateway = {
      getViewer: vi.fn().mockResolvedValue({ login: 'antfu' }),
      listAllNotifications: vi.fn().mockResolvedValue({ items: [], throttled: false }),
      enrichThreads,
      markRead: vi.fn().mockResolvedValue(undefined),
      markDone,
      unsubscribe: vi.fn().mockResolvedValue(undefined),
    }

    const onNotifications = vi.fn()
    const onDismissed = vi.fn()
    const service = new SyncService(db, {
      onNotifications,
      onDismissed,
      onSyncStatus: vi.fn(),
      onUnreadCount: vi.fn(),
    })
    service.setGateway(gateway)
    service.stopPolling()

    // Unpinned read PR becomes merged -> auto-dismissed via preset:closed-or-merged
    await service.refreshItem('pr-10')
    expect(markDone).toHaveBeenCalledTimes(1)
    expect(markDone).toHaveBeenCalledWith('pr-10')
    expect(db.getNotifications().map(i => i.id)).toEqual(['pr-11'])
    expect(db.getDismissedLog()).toHaveLength(1)
    expect(db.getDismissedLog()[0]?.notificationId).toBe('pr-10')
    expect(db.getEnrichment(getEnrichmentCacheKey(baseItem)!)?.state).toBe('merged')
    expect(onDismissed).toHaveBeenCalledTimes(1)

    // Pinned PR becomes merged -> updated in place, NOT dismissed
    await service.refreshItem('pr-11')
    expect(markDone).toHaveBeenCalledTimes(1)
    expect(db.getNotifications()).toHaveLength(1)
    expect(db.getNotifications()[0]?.enrichment?.state).toBe('merged')

    // Dry-run mode -> updated in place with dryRunMatch, NOT dismissed
    const dryRunItem: NotificationItem = {
      ...baseItem,
      id: 'pr-12',
      subjectNumber: 12,
      subjectUrl: 'https://github.com/antfu/unocss/pull/12',
    }
    db.saveSettings({
      ...db.getSettings(),
      dryRun: true,
    })
    db.upsertNotification(dryRunItem)
    await service.refreshItem('pr-12')
    expect(markDone).toHaveBeenCalledTimes(1)
    const refreshedDryRun = db.getNotifications().find(i => i.id === 'pr-12')
    expect(refreshedDryRun?.enrichment?.state).toBe('merged')
    expect(refreshedDryRun?.dryRunMatch?.ruleId).toBe('preset:closed-or-merged')
  })

  it('updates item state in place when refreshed state does not trigger auto-dismiss', async () => {
    const db = makeDb()
    const draftPr: NotificationItem = {
      id: 'pr-20',
      repoOwner: 'antfu',
      repoName: 'unocss',
      repoFullName: 'antfu/unocss',
      title: 'Draft PR',
      reason: 'review_requested',
      unread: false,
      subjectKind: 'pull_request',
      subjectNumber: 20,
      subjectUrl: 'https://github.com/antfu/unocss/pull/20',
      updatedAt: '2026-12-22T10:00:00.000Z',
      pinned: false,
      enrichment: {
        state: 'draft',
        participants: [],
        fetchedAt: Date.now(),
        updatedAt: '2026-12-22T10:00:00.000Z',
      },
    }
    db.replaceNotifications([draftPr])

    const gateway: GitHubGateway = {
      getViewer: vi.fn().mockResolvedValue({ login: 'antfu' }),
      listAllNotifications: vi.fn().mockResolvedValue({ items: [], throttled: false }),
      enrichThreads: vi.fn().mockResolvedValue(new Map([
        [
          getEnrichmentCacheKey(draftPr)!,
          {
            state: 'open',
            participants: [
              { login: 'antfu', isBot: false },
            ],
            commentCount: 3,
            fetchedAt: Date.now(),
            updatedAt: draftPr.updatedAt,
          },
        ],
      ])),
      markRead: vi.fn().mockResolvedValue(undefined),
      markDone: vi.fn().mockResolvedValue(undefined),
      unsubscribe: vi.fn().mockResolvedValue(undefined),
    }

    let latestEmitted: NotificationItem[] = []
    const service = new SyncService(db, {
      onNotifications: (items) => {
        latestEmitted = items
      },
      onDismissed: vi.fn(),
      onSyncStatus: vi.fn(),
      onUnreadCount: vi.fn(),
    })
    service.setGateway(gateway)
    service.stopPolling()

    await service.refreshItem('pr-20')

    expect(db.getNotifications()[0]?.enrichment?.state).toBe('open')
    expect(db.getNotifications()[0]?.enrichment?.commentCount).toBe(3)
    expect(latestEmitted[0]?.enrichment?.state).toBe('open')
    expect(gateway.markDone).not.toHaveBeenCalled()
  })

  it('safely coordinates refreshItem with an active sync (inFlightItems, syncRemovedIds, and refreshed enrichment)', async () => {
    const db = makeDb()
    const prMerged: NotificationItem = {
      id: 'sync-pr-1',
      repoOwner: 'antfu',
      repoName: 'unocss',
      repoFullName: 'antfu/unocss',
      title: 'Will be merged during sync',
      reason: 'subscribed',
      unread: false,
      subjectKind: 'pull_request',
      subjectNumber: 101,
      subjectUrl: 'https://github.com/antfu/unocss/pull/101',
      updatedAt: '2026-12-22T12:00:00.000Z',
      pinned: false,
    }
    const prOpened: NotificationItem = {
      ...prMerged,
      id: 'sync-pr-2',
      title: 'Will become open during sync',
      reason: 'mention',
      subjectNumber: 102,
      subjectUrl: 'https://github.com/antfu/unocss/pull/102',
      updatedAt: '2026-12-22T11:00:00.000Z',
    }
    // Pre-cache both as draft so sync() skips enriching them in enrichMissingThreads
    const freshNow = Date.now()
    db.setEnrichment(getEnrichmentCacheKey(prMerged)!, {
      state: 'open',
      participants: [],
      fetchedAt: freshNow,
      updatedAt: prMerged.updatedAt,
    })
    db.setEnrichment(getEnrichmentCacheKey(prOpened)!, {
      state: 'draft',
      participants: [],
      fetchedAt: freshNow,
      updatedAt: prOpened.updatedAt,
    })
    const extraToEnrich: NotificationItem = {
      ...prOpened,
      id: 'sync-pr-3',
      title: 'Uncached item to pause sync in enrichment',
      subjectNumber: 103,
      subjectUrl: 'https://github.com/antfu/unocss/pull/103',
      updatedAt: '2026-12-22T10:00:00.000Z',
    }

    let releaseSyncEnrich!: () => void
    const syncEnrichGate = new Promise<void>((resolve) => {
      releaseSyncEnrich = resolve
    })
    let notifySyncEnrichStarted!: () => void
    const syncEnrichStarted = new Promise<void>((resolve) => {
      notifySyncEnrichStarted = resolve
    })

    const gateway: GitHubGateway = {
      getViewer: vi.fn().mockResolvedValue({ login: 'antfu' }),
      listAllNotifications: vi.fn().mockResolvedValue({
        items: [prMerged, prOpened, extraToEnrich],
        throttled: false,
      }),
      enrichThreads: vi.fn().mockImplementation(async (targets: NotificationItem[]) => {
        if (targets.some(t => t.id === 'sync-pr-3')) {
          notifySyncEnrichStarted()
          await syncEnrichGate
          return new Map([
            [
              getEnrichmentCacheKey(extraToEnrich)!,
              {
                state: 'open',
                participants: [],
                fetchedAt: Date.now(),
                updatedAt: extraToEnrich.updatedAt,
              },
            ],
          ])
        }
        const map = new Map<string, ThreadEnrichment>()
        for (const t of targets) {
          map.set(getEnrichmentCacheKey(t)!, {
            state: t.id === 'sync-pr-1'
              ? 'merged'
              : 'open',
            participants: [],
            fetchedAt: Date.now(),
            updatedAt: t.updatedAt,
          })
        }
        return map
      }),
      markRead: vi.fn().mockResolvedValue(undefined),
      markDone: vi.fn().mockResolvedValue(undefined),
      unsubscribe: vi.fn().mockResolvedValue(undefined),
    }

    let latestEmitted: NotificationItem[] = []
    const service = new SyncService(db, {
      onNotifications: (items) => {
        latestEmitted = items
      },
      onDismissed: vi.fn(),
      onSyncStatus: vi.fn(),
      onUnreadCount: vi.fn(),
    })
    service.setGateway(gateway)

    const syncPromise = service.sync(true)
    await syncEnrichStarted

    // While sync() is paused in enrichMissingThreads, refresh both items
    await service.refreshItem('sync-pr-1')
    await service.refreshItem('sync-pr-2')

    expect(latestEmitted.map(i => i.id)).toEqual(['sync-pr-2', 'sync-pr-3'])
    expect(latestEmitted.find(i => i.id === 'sync-pr-2')?.enrichment?.state).toBe('open')

    releaseSyncEnrich()
    await syncPromise
    service.stopPolling()

    // sync-pr-1 must NOT be resurrected by sync() finishing; sync-pr-2 must retain its refreshed 'open' state
    expect(db.getNotifications().map(i => i.id)).toEqual(['sync-pr-2', 'sync-pr-3'])
    expect(db.getNotifications().find(i => i.id === 'sync-pr-2')?.enrichment?.state).toBe('open')
  })

  it('deduplicates in-flight refreshes, enforces cooldown, and fails silently on errors or non-enrichable items', async () => {
    vi.useFakeTimers()
    try {
      const db = makeDb()
      const pr: NotificationItem = {
        id: 'pr-30',
        repoOwner: 'antfu',
        repoName: 'unocss',
        repoFullName: 'antfu/unocss',
        title: 'Rate-limited PR',
        reason: 'mention',
        unread: false,
        subjectKind: 'pull_request',
        subjectNumber: 30,
        subjectUrl: 'https://github.com/antfu/unocss/pull/30',
        updatedAt: '2026-12-22T10:00:00.000Z',
        pinned: false,
      }
      const commitItem: NotificationItem = {
        ...pr,
        id: 'commit-1',
        subjectKind: 'commit',
        subjectNumber: undefined,
        subjectUrl: 'https://github.com/antfu/unocss/commit/abc123',
      }
      db.replaceNotifications([pr, commitItem])

      let resolveEnrich!: () => void
      const enrichGate = new Promise<void>((resolve) => {
        resolveEnrich = resolve
      })
      let callCount = 0
      const enrichThreads = vi.fn().mockImplementation(async () => {
        callCount++
        if (callCount === 1) {
          await enrichGate
          return new Map([
            [
              getEnrichmentCacheKey(pr)!,
              {
                state: 'open',
                participants: [],
                fetchedAt: Date.now(),
                updatedAt: pr.updatedAt,
              },
            ],
          ])
        }
        throw new Error('API rate limit exceeded')
      })

      const gateway: GitHubGateway = {
        getViewer: vi.fn().mockResolvedValue({ login: 'antfu' }),
        listAllNotifications: vi.fn().mockResolvedValue({ items: [], throttled: false }),
        enrichThreads,
        markRead: vi.fn().mockResolvedValue(undefined),
        markDone: vi.fn().mockResolvedValue(undefined),
        unsubscribe: vi.fn().mockResolvedValue(undefined),
      }

      const service = new SyncService(db, {
        onNotifications: vi.fn(),
        onDismissed: vi.fn(),
        onSyncStatus: vi.fn(),
        onUnreadCount: vi.fn(),
      })

      // Unauthenticated (no gateway) is a silent no-op
      await service.refreshItem('pr-30')
      expect(enrichThreads).not.toHaveBeenCalled()

      service.setGateway(gateway)
      service.stopPolling()

      // Non-enrichable or missing items do not hit GitHub
      await service.refreshItem('commit-1')
      await service.refreshItem('does-not-exist')
      expect(enrichThreads).not.toHaveBeenCalled()

      // Concurrent calls for the same ID deduplicate to 1 API call
      const first = service.refreshItem('pr-30')
      const second = service.refreshItem('pr-30')
      resolveEnrich()
      await Promise.all([first, second])
      expect(enrichThreads).toHaveBeenCalledTimes(1)

      // Immediate retry within cooldown is suppressed
      await service.refreshItem('pr-30')
      expect(enrichThreads).toHaveBeenCalledTimes(1)

      // After cooldown expires, errors fail silently without wiping stored items
      vi.advanceTimersByTime(3_000)
      await service.refreshItem('pr-30')
      expect(enrichThreads).toHaveBeenCalledTimes(2)
      expect(db.getNotifications().map(i => i.id)).toEqual(['pr-30', 'commit-1'])
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('does not resurrect an item that was manually marked done while refreshItem was in flight', async () => {
    const db = makeDb()
    const pr: NotificationItem = {
      id: 'pr-40',
      repoOwner: 'antfu',
      repoName: 'unocss',
      repoFullName: 'antfu/unocss',
      title: 'Race PR',
      reason: 'mention',
      unread: false,
      subjectKind: 'pull_request',
      subjectNumber: 40,
      subjectUrl: 'https://github.com/antfu/unocss/pull/40',
      updatedAt: '2026-12-22T10:00:00.000Z',
      pinned: false,
    }
    db.replaceNotifications([pr])

    let resolveEnrich!: () => void
    const enrichGate = new Promise<void>((resolve) => {
      resolveEnrich = resolve
    })
    const markDone = vi.fn().mockResolvedValue(undefined)
    const gateway: GitHubGateway = {
      getViewer: vi.fn().mockResolvedValue({ login: 'antfu' }),
      listAllNotifications: vi.fn().mockResolvedValue({ items: [], throttled: false }),
      enrichThreads: vi.fn().mockImplementation(async () => {
        await enrichGate
        return new Map([
          [
            getEnrichmentCacheKey(pr)!,
            {
              state: 'open',
              participants: [],
              fetchedAt: Date.now(),
              updatedAt: pr.updatedAt,
            },
          ],
        ])
      }),
      markRead: vi.fn().mockResolvedValue(undefined),
      markDone,
      unsubscribe: vi.fn().mockResolvedValue(undefined),
    }

    const service = new SyncService(db, {
      onNotifications: vi.fn(),
      onDismissed: vi.fn(),
      onSyncStatus: vi.fn(),
      onUnreadCount: vi.fn(),
    })
    service.setGateway(gateway)
    service.stopPolling()

    const refreshPromise = service.refreshItem('pr-40')
    await service.markDone('pr-40')
    resolveEnrich()
    await refreshPromise

    expect(db.getNotifications()).toHaveLength(0)
    expect(markDone).toHaveBeenCalledTimes(1)
  })
})
