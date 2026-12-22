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
})
