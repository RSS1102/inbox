// @unocss-include
import type { NotificationCategory } from '../../shared/types'

export interface NotificationCategoryMeta {
  id: NotificationCategory
  label: string
  title: string
  singular: string
  plural: string
  icon: string
  iconClass: string
  groupHoverIconClass: string
}

export interface RepoBadgeColumn {
  id: NotificationCategory
  maxCount: number
}

export const NOTIFICATION_CATEGORIES: readonly NotificationCategoryMeta[] = [
  {
    id: 'prs',
    label: 'PRs',
    title: 'Pull requests',
    singular: 'PR',
    plural: 'PRs',
    icon: 'i-octicon-git-pull-request-16',
    iconClass: 'text-emerald-600 dark:text-emerald-400',
    groupHoverIconClass: 'group-hover:text-emerald-600 dark:group-hover:text-emerald-400',
  },
  {
    id: 'issues',
    label: 'Issues',
    title: 'Issues',
    singular: 'issue',
    plural: 'issues',
    icon: 'i-octicon-issue-opened-16',
    iconClass: 'text-sky-600 dark:text-sky-400',
    groupHoverIconClass: 'group-hover:text-sky-600 dark:group-hover:text-sky-400',
  },
  {
    id: 'security',
    label: 'Security',
    title: 'Security alerts & advisories',
    singular: 'security alert',
    plural: 'security alerts',
    icon: 'i-octicon-shield-16',
    iconClass: 'text-rose-600 dark:text-rose-400',
    groupHoverIconClass: 'group-hover:text-rose-600 dark:group-hover:text-rose-400',
  },
  {
    id: 'others',
    label: 'Others',
    title: 'Discussions, releases, CI & other notifications',
    singular: 'other',
    plural: 'others',
    icon: 'i-octicon-bell-16',
    iconClass: 'text-neutral-600 dark:text-neutral-300',
    groupHoverIconClass: 'group-hover:text-neutral-600 dark:group-hover:text-neutral-300',
  },
]

export const BADGE_CATEGORIES: readonly NotificationCategoryMeta[] = [...NOTIFICATION_CATEGORIES].reverse()

export const NOTIFICATION_CATEGORIES_BY_ID: ReadonlyMap<NotificationCategory, NotificationCategoryMeta> = new Map(
  NOTIFICATION_CATEGORIES.map(category => [category.id, category]),
)
