import type { NotificationItem, SubjectKind } from './types'
import { describe, expect, it } from 'vitest'
import {
  countNotificationTabs,
  countSubjectTypes,
  filterNotifications,
  formatRelativeTime,
  groupNotificationsByRepo,
  matchesSubjectType,
  resolveRepoAvatarUrl,
  sortNotificationsByDate,
} from './filter'

const sampleItems: NotificationItem[] = [
  {
    id: '1',
    repoOwner: 'antfu',
    repoName: 'unocss',
    repoFullName: 'antfu/unocss',
    title: 'Support presetWind4',
    reason: 'mention',
    unread: true,
    subjectKind: 'pull_request',
    subjectNumber: 12,
    subjectUrl: 'https://github.com/antfu/unocss/pull/12',
    updatedAt: '2026-12-22T10:00:00.000Z',
    pinned: true,
  },
  {
    id: '2',
    repoOwner: 'vitejs',
    repoName: 'vite',
    repoFullName: 'vitejs/vite',
    title: 'Rolldown bundling bug',
    reason: 'subscribed',
    unread: false,
    subjectKind: 'issue',
    subjectNumber: 88,
    subjectUrl: 'https://github.com/vitejs/vite/issues/88',
    updatedAt: '2026-12-22T11:00:00.000Z',
    pinned: false,
  },
  {
    id: '3',
    repoOwner: 'antfu',
    repoName: 'unocss',
    repoFullName: 'antfu/unocss',
    title: 'Review dark mode tokens',
    reason: 'review_requested',
    unread: true,
    subjectKind: 'pull_request',
    subjectNumber: 19,
    subjectUrl: 'https://github.com/antfu/unocss/pull/19',
    updatedAt: '2026-12-22T09:00:00.000Z',
    pinned: false,
  },
]

describe('filter & grouping helpers', () => {
  it('filters by tab and multi-token search query', () => {
    expect(filterNotifications(sampleItems, 'unread', '').map(i => i.id)).toEqual(['1', '3'])
    expect(filterNotifications(sampleItems, 'mentions', '').map(i => i.id)).toEqual(['1', '3'])
    expect(filterNotifications(sampleItems, 'pinned', '').map(i => i.id)).toEqual(['1'])
    expect(filterNotifications(sampleItems, 'inbox', 'vite #88').map(i => i.id)).toEqual(['2'])
  })

  it('sorts newest first and groups by repository sorted by count descending', () => {
    const sorted = sortNotificationsByDate(sampleItems)
    expect(sorted.map(i => i.id)).toEqual(['2', '1', '3'])

    const groups = groupNotificationsByRepo(sorted)
    expect(groups.map(g => `${g.repoFullName}:${g.unreadCount}/${g.items.length}`)).toEqual([
      'antfu/unocss:2/2',
      'vitejs/vite:0/1',
    ])
    expect(groups[0]?.repoOwnerAvatarUrl).toBe('https://github.com/antfu.png?size=40')
    expect(groups[1]?.repoOwnerAvatarUrl).toBe('https://github.com/vitejs.png?size=40')
    expect(groups[0]).toMatchObject({ prCount: 2, issueCount: 0, otherCount: 0 })
    expect(groups[1]).toMatchObject({ prCount: 0, issueCount: 1, otherCount: 0 })
  })

  it('tracks prCount, issueCount, and otherCount per repository group', () => {
    const items: NotificationItem[] = [
      { ...sampleItems[0], id: 'p1', subjectKind: 'pull_request' },
      { ...sampleItems[0], id: 'p2', subjectKind: 'pull_request' },
      { ...sampleItems[0], id: 'i1', subjectKind: 'issue' },
      { ...sampleItems[0], id: 'd1', subjectKind: 'discussion' },
      { ...sampleItems[0], id: 'r1', subjectKind: 'release' },
      { ...sampleItems[0], id: 'c1', subjectKind: 'commit' },
      { ...sampleItems[0], id: 'cs1', subjectKind: 'check_suite' },
      { ...sampleItems[0], id: 's1', subjectKind: 'security_alert' },
      { ...sampleItems[0], id: 'o1', subjectKind: 'other' },
      { ...sampleItems[1], id: 'v1', subjectKind: 'discussion' },
    ]

    const groups = groupNotificationsByRepo(items)
    expect(groups).toHaveLength(2)
    expect(groups[0]).toMatchObject({
      repoFullName: 'antfu/unocss',
      prCount: 2,
      issueCount: 1,
      otherCount: 6,
    })
    expect(groups[0]?.items).toHaveLength(9)
    expect(groups[1]).toMatchObject({
      repoFullName: 'vitejs/vite',
      prCount: 0,
      issueCount: 0,
      otherCount: 1,
    })
    expect(groups[1]?.items).toHaveLength(1)
  })

  it('prefers explicit repo owner avatar URL and breaks group count ties by latest activity', () => {
    const items: NotificationItem[] = [
      {
        ...sampleItems[0],
        id: 'a1',
        repoOwner: 'nuxt',
        repoName: 'nuxt',
        repoFullName: 'nuxt/nuxt',
        repoOwnerAvatarUrl: 'https://avatars.githubusercontent.com/u/23360933?v=4',
        updatedAt: '2026-12-22T08:00:00.000Z',
      },
      {
        ...sampleItems[1],
        id: 'b1',
        repoOwner: 'vueuse',
        repoName: 'vueuse',
        repoFullName: 'vueuse/vueuse',
        updatedAt: '2026-12-22T11:30:00.000Z',
      },
    ]

    const groups = groupNotificationsByRepo(items)
    expect(groups.map(g => g.repoFullName)).toEqual(['vueuse/vueuse', 'nuxt/nuxt'])
    expect(groups[0]?.repoOwnerAvatarUrl).toBe('https://github.com/vueuse.png?size=40')
    expect(groups[1]?.repoOwnerAvatarUrl).toBe('https://avatars.githubusercontent.com/u/23360933?v=4')
    expect(resolveRepoAvatarUrl('')).toBeUndefined()
  })

  it('formats compact relative timestamps', () => {
    const now = Date.parse('2026-12-22T12:00:00.000Z')
    expect(formatRelativeTime('2026-12-22T11:59:30.000Z', now)).toBe('now')
    expect(formatRelativeTime('2026-12-22T11:45:00.000Z', now)).toBe('15m')
    expect(formatRelativeTime('2026-12-22T09:00:00.000Z', now)).toBe('3h')
    expect(formatRelativeTime('2026-12-19T12:00:00.000Z', now)).toBe('3d')
  })

  it('computes all tab counts in a single pass and handles large lists accurately', () => {
    const counts = countNotificationTabs(sampleItems)
    expect(counts).toEqual({
      inbox: 3,
      unread: 2,
      participating: 2,
      mentions: 2,
      pinned: 1,
    })

    const largeList: NotificationItem[] = Array.from({ length: 1000 }, (_, i) => ({
      id: `bulk-${i}`,
      repoOwner: 'org',
      repoName: `repo-${i % 10}`,
      repoFullName: `org/repo-${i % 10}`,
      title: `Fix issue ${i}`,
      reason: i % 4 === 0
        ? 'mention'
        : 'subscribed',
      unread: i % 2 === 0,
      subjectKind: 'issue',
      subjectNumber: i + 1,
      subjectUrl: `https://github.com/org/repo-${i % 10}/issues/${i + 1}`,
      updatedAt: new Date(Date.parse('2026-12-22T00:00:00.000Z') + i * 1000).toISOString(),
      pinned: i % 10 === 0,
    }))

    expect(countNotificationTabs(largeList)).toEqual({
      inbox: 1000,
      unread: 500,
      participating: 250,
      mentions: 250,
      pinned: 100,
    })

    const sorted = sortNotificationsByDate(largeList)
    expect(sorted[0]?.id).toBe('bulk-999')
    expect(sorted[999]?.id).toBe('bulk-0')

    const groups = groupNotificationsByRepo(sorted)
    expect(groups).toHaveLength(10)
    expect(groups[0]?.items).toHaveLength(100)

    const matched = filterNotifications(sorted, 'mentions', 'repo-0 #101')
    expect(matched.map(i => i.id)).toEqual(['bulk-100'])
  })

  it('classifies every SubjectKind into issues, prs, or others', () => {
    const otherKinds: SubjectKind[] = [
      'discussion',
      'commit',
      'release',
      'security_alert',
      'check_suite',
      'repo',
      'other',
    ]

    expect(matchesSubjectType({ subjectKind: 'issue' }, 'all')).toBe(true)
    expect(matchesSubjectType({ subjectKind: 'issue' }, 'issues')).toBe(true)
    expect(matchesSubjectType({ subjectKind: 'issue' }, 'prs')).toBe(false)
    expect(matchesSubjectType({ subjectKind: 'issue' }, 'others')).toBe(false)

    expect(matchesSubjectType({ subjectKind: 'pull_request' }, 'all')).toBe(true)
    expect(matchesSubjectType({ subjectKind: 'pull_request' }, 'issues')).toBe(false)
    expect(matchesSubjectType({ subjectKind: 'pull_request' }, 'prs')).toBe(true)
    expect(matchesSubjectType({ subjectKind: 'pull_request' }, 'others')).toBe(false)

    for (const kind of otherKinds) {
      expect(matchesSubjectType({ subjectKind: kind }, 'all')).toBe(true)
      expect(matchesSubjectType({ subjectKind: kind }, 'issues')).toBe(false)
      expect(matchesSubjectType({ subjectKind: kind }, 'prs')).toBe(false)
      expect(matchesSubjectType({ subjectKind: kind }, 'others')).toBe(true)
    }
  })

  it('filters by subjectType alongside status tabs, search queries, and repo grouping', () => {
    const mixedItems: NotificationItem[] = [
      ...sampleItems,
      {
        id: '4',
        repoOwner: 'vitejs',
        repoName: 'vite',
        repoFullName: 'vitejs/vite',
        title: 'v8.0.0 release notes',
        reason: 'subscribed',
        unread: true,
        subjectKind: 'release',
        subjectUrl: 'https://github.com/vitejs/vite/releases/tag/v8.0.0',
        updatedAt: '2026-12-22T11:30:00.000Z',
        pinned: false,
      },
      {
        id: '5',
        repoOwner: 'nuxt',
        repoName: 'nuxt',
        repoFullName: 'nuxt/nuxt',
        title: 'RFC: Server islands discussion',
        reason: 'comment',
        unread: true,
        subjectKind: 'discussion',
        subjectNumber: 42,
        subjectUrl: 'https://github.com/nuxt/nuxt/discussions/42',
        updatedAt: '2026-12-22T11:45:00.000Z',
        pinned: true,
      },
      {
        id: '6',
        repoOwner: 'nuxt',
        repoName: 'nuxt',
        repoFullName: 'nuxt/nuxt',
        title: 'Security alert in dependency',
        reason: 'security_alert',
        unread: false,
        subjectKind: 'security_alert',
        subjectUrl: 'https://github.com/nuxt/nuxt/security/dependabot/1',
        updatedAt: '2026-12-22T08:00:00.000Z',
        pinned: false,
      },
    ]

    expect(filterNotifications(mixedItems, 'inbox', '', 'all').map(i => i.id)).toEqual(['1', '2', '3', '4', '5', '6'])
    expect(filterNotifications(mixedItems, 'inbox', '', 'issues').map(i => i.id)).toEqual(['2'])
    expect(filterNotifications(mixedItems, 'inbox', '', 'prs').map(i => i.id)).toEqual(['1', '3'])
    expect(filterNotifications(mixedItems, 'inbox', '', 'others').map(i => i.id)).toEqual(['4', '5', '6'])

    // Combine subjectType with status tabs and search queries
    expect(filterNotifications(mixedItems, 'unread', '', 'others').map(i => i.id)).toEqual(['4', '5'])
    expect(filterNotifications(mixedItems, 'pinned', '', 'others').map(i => i.id)).toEqual(['5'])
    expect(filterNotifications(mixedItems, 'mentions', '', 'prs').map(i => i.id)).toEqual(['1', '3'])
    expect(filterNotifications(mixedItems, 'mentions', '', 'issues')).toEqual([])
    expect(filterNotifications(mixedItems, 'inbox', 'nuxt rfc', 'others').map(i => i.id)).toEqual(['5'])
    expect(filterNotifications(mixedItems, 'inbox', 'nuxt rfc', 'issues')).toEqual([])

    // Repo grouping hides repos with 0 matching items and updates repo counts
    const issueGroups = groupNotificationsByRepo(filterNotifications(mixedItems, 'inbox', '', 'issues'))
    expect(issueGroups.map(g => `${g.repoFullName}:${g.unreadCount}/${g.items.length}`)).toEqual([
      'vitejs/vite:0/1',
    ])

    const prGroups = groupNotificationsByRepo(filterNotifications(mixedItems, 'inbox', '', 'prs'))
    expect(prGroups.map(g => `${g.repoFullName}:${g.unreadCount}/${g.items.length}`)).toEqual([
      'antfu/unocss:2/2',
    ])

    const otherGroups = groupNotificationsByRepo(filterNotifications(mixedItems, 'inbox', '', 'others'))
    expect(otherGroups.map(g => `${g.repoFullName}:${g.unreadCount}/${g.items.length}`)).toEqual([
      'nuxt/nuxt:1/2',
      'vitejs/vite:1/1',
    ])

    // Subject type counts and subject-scoped tab counts
    expect(countSubjectTypes(mixedItems)).toEqual({
      all: 6,
      issues: 1,
      prs: 2,
      others: 3,
    })
    expect(countSubjectTypes([])).toEqual({
      all: 0,
      issues: 0,
      prs: 0,
      others: 0,
    })
    expect(countNotificationTabs(mixedItems, 'issues')).toEqual({
      inbox: 1,
      unread: 0,
      participating: 0,
      mentions: 0,
      pinned: 0,
    })
    expect(countNotificationTabs(mixedItems, 'prs')).toEqual({
      inbox: 2,
      unread: 2,
      participating: 2,
      mentions: 2,
      pinned: 1,
    })
    expect(countNotificationTabs(mixedItems, 'others')).toEqual({
      inbox: 3,
      unread: 2,
      participating: 1,
      mentions: 0,
      pinned: 1,
    })
  })
})
