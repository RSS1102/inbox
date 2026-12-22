import type { FilterTab, NotificationItem, RepoGroup } from './types'
import { MENTION_REVIEW_REASONS, PARTICIPATING_REASONS } from './constants'

export function filterNotifications(
  items: NotificationItem[],
  tab: Exclude<FilterTab, 'dismissed'>,
  query: string,
): NotificationItem[] {
  const normalizedQuery = query.trim().toLowerCase()

  return items.filter((item) => {
    if (tab === 'unread' && !item.unread)
      return false
    if (tab === 'participating' && !PARTICIPATING_REASONS.has(item.reason))
      return false
    if (tab === 'mentions' && !MENTION_REVIEW_REASONS.has(item.reason))
      return false
    if (tab === 'pinned' && !item.pinned)
      return false

    if (!normalizedQuery)
      return true

    const haystack = [
      item.title,
      item.repoFullName,
      item.reason,
      item.subjectNumber
        ? `#${item.subjectNumber}`
        : '',
      item.enrichment?.author?.login ?? '',
    ].join(' ').toLowerCase()

    return normalizedQuery.split(/\s+/).every(token => haystack.includes(token))
  })
}

export function sortNotificationsByDate(items: NotificationItem[]): NotificationItem[] {
  return [...items].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
}

export function resolveRepoAvatarUrl(repoOwner: string, avatarUrl?: string): string | undefined {
  if (avatarUrl)
    return avatarUrl
  const owner = repoOwner.trim()
  return owner
    ? `https://github.com/${encodeURIComponent(owner)}.png?size=40`
    : undefined
}

export function groupNotificationsByRepo(items: NotificationItem[]): RepoGroup[] {
  const groups = new Map<string, { group: RepoGroup, latestUpdatedAt: number }>()

  for (const item of items) {
    let entry = groups.get(item.repoFullName)
    if (!entry) {
      entry = {
        group: {
          repoFullName: item.repoFullName,
          repoOwner: item.repoOwner,
          repoName: item.repoName,
          repoOwnerAvatarUrl: item.repoOwnerAvatarUrl,
          items: [],
          unreadCount: 0,
        },
        latestUpdatedAt: Number.NEGATIVE_INFINITY,
      }
      groups.set(item.repoFullName, entry)
    }
    if (!entry.group.repoOwnerAvatarUrl && item.repoOwnerAvatarUrl)
      entry.group.repoOwnerAvatarUrl = item.repoOwnerAvatarUrl
    entry.group.items.push(item)
    if (item.unread)
      entry.group.unreadCount++
    const ts = Date.parse(item.updatedAt)
    if (!Number.isNaN(ts) && ts > entry.latestUpdatedAt)
      entry.latestUpdatedAt = ts
  }

  return Array.from(groups.values())
    .sort((a, b) => {
      if (b.group.items.length !== a.group.items.length)
        return b.group.items.length - a.group.items.length
      if (b.latestUpdatedAt !== a.latestUpdatedAt)
        return b.latestUpdatedAt - a.latestUpdatedAt
      return a.group.repoFullName.localeCompare(b.group.repoFullName)
    })
    .map(({ group }) => ({
      ...group,
      repoOwnerAvatarUrl: resolveRepoAvatarUrl(group.repoOwner, group.repoOwnerAvatarUrl),
    }))
}

export function formatRelativeTime(isoDate: string, now = Date.now()): string {
  const ts = Date.parse(isoDate)
  if (Number.isNaN(ts))
    return ''

  const diffSeconds = Math.max(0, Math.floor((now - ts) / 1000))
  if (diffSeconds < 60)
    return 'now'
  const diffMinutes = Math.floor(diffSeconds / 60)
  if (diffMinutes < 60)
    return `${diffMinutes}m`
  const diffHours = Math.floor(diffMinutes / 60)
  if (diffHours < 24)
    return `${diffHours}h`
  const diffDays = Math.floor(diffHours / 24)
  if (diffDays < 30)
    return `${diffDays}d`
  const diffMonths = Math.floor(diffDays / 30)
  if (diffMonths < 12)
    return `${diffMonths}mo`
  return `${Math.floor(diffMonths / 12)}y`
}
