import type { NotificationItem } from './types'
import { describe, expect, it } from 'vitest'
import {
  countNotificationTabs,
  filterNotifications,
  formatRelativeTime,
  groupNotificationsByRepo,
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
})
