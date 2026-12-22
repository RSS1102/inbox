import type { NotificationItem } from './types'
import { describe, expect, it } from 'vitest'
import {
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
})
