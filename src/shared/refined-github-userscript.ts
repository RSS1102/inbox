import type { RefinedGitHubUserscriptSettings } from './types'

export const REFINED_GITHUB_USERSCRIPT_REPO_URL = 'https://github.com/antfu/refined-github-userscript'

type RefinedGitHubUserscriptFeatureKey = 'imageLightbox' | 'lastRead' | 'notifications'

type RefinedGitHubUserscriptOptionKey = Exclude<
  keyof RefinedGitHubUserscriptSettings,
  RefinedGitHubUserscriptFeatureKey
>

interface RefinedGitHubUserscriptOptionDescriptor {
  key: RefinedGitHubUserscriptOptionKey
  label: string
  description: string
}

interface RefinedGitHubUserscriptFeatureDescriptor {
  key: RefinedGitHubUserscriptFeatureKey
  id: 'image-lightbox' | 'last-read' | 'notifications'
  name: string
  appliesTo: string
  description: string
  options: readonly RefinedGitHubUserscriptOptionDescriptor[]
}

export const DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS: RefinedGitHubUserscriptSettings = {
  imageLightbox: true,
  lastRead: true,
  lastReadAutoScroll: true,
  notifications: false,
  notificationsAutoMarkDone: true,
  notificationsHideCheckbox: true,
  notificationsHideIssueNumber: true,
  notificationsHideEmptyInboxImage: true,
  notificationsEnhanceShelf: true,
  notificationsShowDetails: false,
  notificationsShowReactions: false,
}

export const REFINED_GITHUB_USERSCRIPT_FEATURES: readonly RefinedGitHubUserscriptFeatureDescriptor[] = [
  {
    key: 'imageLightbox',
    id: 'image-lightbox',
    name: 'Image Lightbox',
    appliesTo: 'Pull Requests & Issues',
    description: 'Click images in PR and issue comments to view in a keyboard-accessible full-screen lightbox with per-comment gallery, zoom, and smart breadcrumb titles.',
    options: [],
  },
  {
    key: 'lastRead',
    id: 'last-read',
    name: 'Last Read Indicator',
    appliesTo: 'Issues, PRs & Discussions',
    description: 'Tracks your latest read timeline position per thread and inserts a "Last read until here" divider with relative time on subsequent visits.',
    options: [
      {
        key: 'lastReadAutoScroll',
        label: 'Auto-scroll to last read position',
        description: 'Smoothly scroll to the "Last read until here" divider when reopening a thread.',
      },
    ],
  },
  {
    key: 'notifications',
    id: 'notifications',
    name: 'Refined Notifications',
    appliesTo: '/notifications & shelf',
    description: 'Enhances GitHub\'s /notifications page with cleaner rows, auto-refresh, and auto-mark-done rules, plus a Quick Done floating button on pages with the notification shelf.',
    options: [
      {
        key: 'notificationsAutoMarkDone',
        label: 'Auto mark done on /notifications',
        description: 'Automatically mark closed/merged, Renovate/Dependabot, silent PR commit, cancelled CI, and stale notifications done in GitHub\'s inbox view.',
      },
      {
        key: 'notificationsHideCheckbox',
        label: 'Hide row checkboxes',
        description: 'Hide the selection checkboxes on GitHub\'s /notifications list items for a cleaner layout.',
      },
      {
        key: 'notificationsHideIssueNumber',
        label: 'Hide issue / PR numbers',
        description: 'Hide #123 numbers in GitHub\'s /notifications list rows.',
      },
      {
        key: 'notificationsHideEmptyInboxImage',
        label: 'Hide empty inbox illustration',
        description: 'Hide the blankslate artwork when GitHub\'s /notifications inbox is empty.',
      },
      {
        key: 'notificationsEnhanceShelf',
        label: 'Enhance notification shelf',
        description: 'Hide the top notification shelf and add a Quick Done floating button plus "Mark done after comment / merge" checkboxes.',
      },
      {
        key: 'notificationsShowDetails',
        label: 'Detail preview hovercard',
        description: 'Show a rendered markdown hover preview on /notifications titles (fetches GitHub REST API).',
      },
      {
        key: 'notificationsShowReactions',
        label: 'Reactions preview badges',
        description: 'Display notable emoji reaction counts (≥3) inline on /notifications rows (fetches GitHub REST API).',
      },
    ],
  },
] as const

export function mergeRefinedGitHubUserscriptSettings(
  partial?: Partial<RefinedGitHubUserscriptSettings>,
): RefinedGitHubUserscriptSettings {
  if (!partial)
    return { ...DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS }

  const resolved: RefinedGitHubUserscriptSettings = {
    ...DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS,
  }

  for (const key of Object.keys(DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS) as Array<keyof RefinedGitHubUserscriptSettings>) {
    if (typeof partial[key] === 'boolean')
      resolved[key] = partial[key]
  }

  return resolved
}

export function isAnyUserscriptFeatureEnabled(settings: RefinedGitHubUserscriptSettings): boolean {
  return REFINED_GITHUB_USERSCRIPT_FEATURES.some(feature => settings[feature.key])
}

export function areAllUserscriptFeaturesEnabled(settings: RefinedGitHubUserscriptSettings): boolean {
  return REFINED_GITHUB_USERSCRIPT_FEATURES.every(feature => settings[feature.key])
}

export function setAllUserscriptFeatures(
  current: RefinedGitHubUserscriptSettings,
  enabled: boolean,
): RefinedGitHubUserscriptSettings {
  return {
    ...current,
    imageLightbox: enabled,
    lastRead: enabled,
    notifications: enabled,
  }
}
