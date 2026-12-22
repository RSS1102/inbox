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
})
