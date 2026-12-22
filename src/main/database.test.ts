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

    db.setThreadSummary('antfu/unocss#pull_request#7', {
      state: 'open',
      updatedAt: item.updatedAt,
      bodyExcerpt: 'Summary excerpt',
      labels: [
        { name: 'feat', color: '0075ca' },
      ],
      commentCount: 2,
      additions: 12,
      deletions: 3,
      changedFiles: 2,
      fetchedAt: 456,
    })
    expect(db.getThreadSummary('antfu/unocss#pull_request#7')?.bodyExcerpt).toBe('Summary excerpt')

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
    expect(loaded.presets.outdatedCi).toBe(true)
    expect(loaded.presets.olderReleases).toBe(true)
    expect(loaded.presets.staleOrResolvedApprovals).toBe(true)
    expect(loaded.presets.cancelledCi).toBe(false)
    expect(loaded.presets.staleDays).toBe(5)
  })

  it('persists and batches branch head cache entries', () => {
    const db = createDb()
    db.setBranchHeads([
      [
        'antfu/unocss#branch#main',
        {
          oid: 'abc1234',
          committedDate: '2026-12-22T10:00:00.000Z',
          pushedDate: '2026-12-22T10:01:00.000Z',
          fetchedAt: 1000,
        },
      ],
      [
        'antfu/unocss#branch#feat/foo',
        {
          oid: 'def5678',
          committedDate: '2026-12-22T11:00:00.000Z',
          fetchedAt: 2000,
        },
      ],
    ])

    expect(db.getBranchHead('antfu/unocss#branch#main')?.oid).toBe('abc1234')
    expect(db.getBranchHead('antfu/unocss#branch#missing')).toBeNull()

    const batch = db.getBranchHeads([
      'antfu/unocss#branch#main',
      'antfu/unocss#branch#feat/foo',
      'antfu/unocss#branch#missing',
    ])
    expect(batch.size).toBe(2)
    expect(batch.get('antfu/unocss#branch#feat/foo')?.committedDate).toBe('2026-12-22T11:00:00.000Z')
  })

  it('supports single-row lookups, batch enrichment/notification transactions, and cache invalidation', () => {
    const db = createDb()
    const itemA: NotificationItem = {
      id: 'a',
      repoOwner: 'antfu',
      repoName: 'unocss',
      repoFullName: 'antfu/unocss',
      title: 'Item A',
      reason: 'mention',
      unread: true,
      subjectKind: 'pull_request',
      subjectNumber: 1,
      subjectUrl: 'https://github.com/antfu/unocss/pull/1',
      updatedAt: '2026-12-22T10:00:00.000Z',
      pinned: false,
    }
    const itemB: NotificationItem = {
      ...itemA,
      id: 'b',
      title: 'Item B',
      subjectNumber: 2,
      subjectUrl: 'https://github.com/antfu/unocss/pull/2',
    }

    db.upsertNotifications([itemA, itemB])
    expect(db.hasNotification('a')).toBe(true)
    expect(db.hasNotification('missing')).toBe(false)
    expect(db.getNotification('b')?.title).toBe('Item B')
    expect(db.getNotification('missing')).toBeNull()

    db.setPinned('a', true)
    expect(db.getNotification('a')?.pinned).toBe(true)
    db.setPinned('a', false)
    expect(db.getNotification('a')?.pinned).toBe(false)

    db.setEnrichments([
      [
        'antfu/unocss#pull_request#1',
        {
          state: 'merged',
          participants: [],
          fetchedAt: 10,
          updatedAt: itemA.updatedAt,
        },
      ],
      [
        'antfu/unocss#pull_request#2',
        {
          state: 'open',
          participants: [],
          fetchedAt: 20,
          updatedAt: itemB.updatedAt,
        },
      ],
    ])
    const batch = db.getEnrichments([
      'antfu/unocss#pull_request#1',
      'antfu/unocss#pull_request#2',
      'antfu/unocss#pull_request#999',
    ])
    expect(batch.size).toBe(2)
    expect(batch.get('antfu/unocss#pull_request#1')?.state).toBe('merged')
    expect(batch.get('antfu/unocss#pull_request#2')?.state).toBe('open')

    // Mutating returned settings/rules must not corrupt the internal cache
    const settings = db.getSettings()
    settings.dryRun = true
    expect(db.getSettings().dryRun).toBe(false)

    db.saveCustomRules([
      {
        id: 'r1',
        name: 'Rule 1',
        enabled: true,
        action: 'markDone',
        repoPattern: 'antfu/*',
      },
    ])
    expect(db.getCustomRules()).toHaveLength(1)
    db.deleteKv('custom_rules')
    expect(db.getCustomRules()).toHaveLength(0)
  })
})
