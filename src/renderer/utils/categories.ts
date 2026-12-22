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
  },
  {
    id: 'issues',
    label: 'Issues',
    title: 'Issues',
    singular: 'issue',
    plural: 'issues',
    icon: 'i-octicon-issue-opened-16',
    iconClass: 'text-sky-600 dark:text-sky-400',
  },
  {
    id: 'discussions',
    label: 'Discussions',
    title: 'Discussions',
    singular: 'discussion',
    plural: 'discussions',
    icon: 'i-octicon-comment-discussion-16',
    iconClass: 'text-violet-600 dark:text-violet-400',
  },
  {
    id: 'releases',
    label: 'Releases',
    title: 'Releases',
    singular: 'release',
    plural: 'releases',
    icon: 'i-octicon-tag-16',
    iconClass: 'text-blue-600 dark:text-blue-400',
  },
  {
    id: 'security',
    label: 'Security',
    title: 'Security alerts & advisories',
    singular: 'security alert',
    plural: 'security alerts',
    icon: 'i-octicon-shield-16',
    iconClass: 'text-rose-600 dark:text-rose-400',
  },
  {
    id: 'ci',
    label: 'CI',
    title: 'CI & workflow activities',
    singular: 'CI activity',
    plural: 'CI activities',
    icon: 'i-octicon-workflow-16',
    iconClass: 'text-amber-600 dark:text-amber-400',
  },
  {
    id: 'others',
    label: 'Others',
    title: 'Commits & other notifications',
    singular: 'other',
    plural: 'others',
    icon: 'i-octicon-bell-16',
    iconClass: 'text-neutral-500 dark:text-neutral-400',
  },
]

export const BADGE_CATEGORIES: readonly NotificationCategoryMeta[] = [...NOTIFICATION_CATEGORIES].reverse()

export const NOTIFICATION_CATEGORIES_BY_ID: ReadonlyMap<NotificationCategory, NotificationCategoryMeta> = new Map(
  NOTIFICATION_CATEGORIES.map(category => [category.id, category]),
)
