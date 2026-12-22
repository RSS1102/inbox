import type { DismissedEntry, NotificationItem } from '../shared/types'
import { afterEach, describe, expect, it } from 'vitest'
import { AppDatabase } from './database'

const databases: AppDatabase[] = []

function createDb(): AppDatabase {
  const db = new AppDatabase(':memory:')
  databases.push(db)
  return db
}

afterEach(() => {
  while (databases.length > 0)
    databases.pop()!.close()
})

describe('appDatabase', () => {
  it('persists settings, pins, notifications, enrichment, and dismissed log', () => {
    const db = createDb()

    const initial = db.getSettings()
    expect(initial.autoDismissEnabled).toBe(true)
    db.saveSettings({ ...initial, dryRun: true })
    expect(db.getSettings().dryRun).toBe(true)

    const item: NotificationItem = {
      id: 'n1',
      repoOwner: 'antfu',
      repoName: 'unocss',
      repoFullName: 'antfu/unocss',
      title: 'Test item',
      reason: 'mention',
      unread: true,
      subjectKind: 'pull_request',
      subjectNumber: 7,
      subjectUrl: 'https://github.com/antfu/unocss/pull/7',
      updatedAt: '2026-12-22T10:00:00.000Z',
      pinned: false,
    }

    db.replaceNotifications([item])
    db.setPinned('n1', true)
    expect(db.getNotifications()[0]?.pinned).toBe(true)

    db.setEnrichment('antfu/unocss#pull_request#7', {
      state: 'open',
      participants: [],
      fetchedAt: 123,
      updatedAt: item.updatedAt,
    })
    expect(db.getEnrichment('antfu/unocss#pull_request#7')?.state).toBe('open')

    const entry: DismissedEntry = {
      id: 'n1:1',
      notificationId: 'n1',
      repoFullName: 'antfu/unocss',
      title: 'Test item',
      reason: 'subscribed',
      subjectKind: 'pull_request',
      subjectNumber: 7,
      subjectUrl: item.subjectUrl,
      ruleId: 'preset:closed-or-merged',
      ruleName: 'Closed / merged',
      action: 'markDone',
      dismissedAt: '2026-12-22T10:05:00.000Z',
      dryRun: false,
    }
    db.addDismissedEntries([entry])
    expect(db.getDismissedLog()).toHaveLength(1)

    db.clearDismissedLog()
    expect(db.getDismissedLog()).toHaveLength(0)
  })

  it('deduplicates duplicate notification IDs during replaceNotifications without failing', () => {
    const db = createDb()
    const item: NotificationItem = {
      id: 'dup-1',
      repoOwner: 'antfu',
      repoName: 'unocss',
      repoFullName: 'antfu/unocss',
      title: 'Original title',
      reason: 'mention',
      unread: true,
      subjectKind: 'issue',
      subjectNumber: 1,
      subjectUrl: 'https://github.com/antfu/unocss/issues/1',
      updatedAt: '2026-12-22T10:00:00.000Z',
      pinned: false,
    }

    db.replaceNotifications([
      item,
      { ...item, title: 'Updated title' },
    ])
    const stored = db.getNotifications()
    expect(stored).toHaveLength(1)
    expect(stored[0]?.title).toBe('Updated title')
  })

  it('merges missing preset defaults into existing persisted settings', () => {
    const db = createDb()
    db.setKv('settings', JSON.stringify({
      autoDismissEnabled: true,
      presets: {
        closedOrMerged: false,
        dependencyBots: true,
        prCommitPushed: true,
        cancelledCi: false,
        staleReviewOrCi: true,
        staleDays: 5,
      },
    }))

    const loaded = db.getSettings()
    expect(loaded.presets.closedOrMerged).toBe(false)
    expect(loaded.presets.ciActivity).toBe(true)
    expect(loaded.presets.olderReleases).toBe(true)
    expect(loaded.presets.cancelledCi).toBe(false)
    expect(loaded.presets.staleDays).toBe(5)
  })
})
