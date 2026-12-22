// @env node
import type {
  EnrichedState,
  NotificationItem,
  ReviewDecision,
  SubjectKind,
  ThreadSummary,
} from '../shared/types'
import { REASON_META } from '../shared/constants'
import { formatRelativeTime } from '../shared/filter'
import { formatLabelColors, formatPreviewCardShadow } from '../shared/hover-preview'
import { resolveSubjectNumber } from '../shared/url'

type PreviewIconKey
  = | 'pr-open'
    | 'pr-draft'
    | 'pr-merged'
    | 'pr-closed'
    | 'issue-open'
    | 'issue-closed'
    | 'discussion-open'
    | 'discussion-closed'
    | 'release'
    | 'commit'
    | 'check-suite'
    | 'security'
    | 'bell'

type PreviewTone = 'emerald' | 'purple' | 'red' | 'neutral' | 'sky' | 'amber'

interface PreviewLabelModel {
  name: string
  background: string
  border: string
  color: string
}

interface PreviewReviewModel {
  label: string
  tone: 'emerald' | 'red' | 'amber'
}

interface PreviewLatestCommentModel {
  authorLogin?: string
  authorAvatarUrl?: string
  relativeTime?: string
  bodyExcerpt: string
}

interface PreviewCardModel {
  theme: 'light' | 'dark'
  repoFullName: string
  subjectNumber?: number
  title: string
  iconKey: PreviewIconKey
  iconTone: PreviewTone
  stateLabel?: string
  stateTone?: PreviewTone
  reasonLabel?: string
  relativeTime: string
  unread: boolean
  pinned: boolean
  authorLogin?: string
  authorAvatarUrl?: string
  createdRelativeTime?: string
  commentCount?: number
  labels: PreviewLabelModel[]
  bodyExcerpt?: string
  additions?: number
  deletions?: number
  changedFiles?: number
  review?: PreviewReviewModel
  headRefName?: string
  baseRefName?: string
  latestComment?: PreviewLatestCommentModel
  loading: boolean
}

interface StateVisual {
  iconKey: PreviewIconKey
  iconTone: PreviewTone
  stateLabel?: string
  stateTone?: PreviewTone
}

const STATIC_KIND_VISUALS: Partial<Record<SubjectKind, StateVisual>> = {
  release: {
    iconKey: 'release',
    iconTone: 'sky',
    stateLabel: 'Release',
    stateTone: 'sky',
  },
  commit: {
    iconKey: 'commit',
    iconTone: 'neutral',
    stateLabel: 'Commit',
    stateTone: 'neutral',
  },
  check_suite: {
    iconKey: 'check-suite',
    iconTone: 'neutral',
    stateLabel: 'Workflow',
    stateTone: 'neutral',
  },
  security_alert: {
    iconKey: 'security',
    iconTone: 'red',
    stateLabel: 'Security',
    stateTone: 'red',
  },
}

const PR_STATE_VISUALS: Record<EnrichedState, StateVisual> = {
  merged: {
    iconKey: 'pr-merged',
    iconTone: 'purple',
    stateLabel: 'Merged',
    stateTone: 'purple',
  },
  closed: {
    iconKey: 'pr-closed',
    iconTone: 'red',
    stateLabel: 'Closed',
    stateTone: 'red',
  },
  draft: {
    iconKey: 'pr-draft',
    iconTone: 'neutral',
    stateLabel: 'Draft',
    stateTone: 'neutral',
  },
  open: {
    iconKey: 'pr-open',
    iconTone: 'emerald',
    stateLabel: 'Open',
    stateTone: 'emerald',
  },
  unknown: { iconKey: 'pr-open', iconTone: 'emerald' },
}

const ISSUE_STATE_VISUALS: Record<EnrichedState, StateVisual> = {
  closed: {
    iconKey: 'issue-closed',
    iconTone: 'purple',
    stateLabel: 'Closed',
    stateTone: 'purple',
  },
  open: {
    iconKey: 'issue-open',
    iconTone: 'emerald',
    stateLabel: 'Open',
    stateTone: 'emerald',
  },
  merged: { iconKey: 'issue-open', iconTone: 'emerald' },
  draft: { iconKey: 'issue-open', iconTone: 'emerald' },
  unknown: { iconKey: 'issue-open', iconTone: 'emerald' },
}

const DISCUSSION_STATE_VISUALS: Record<EnrichedState, StateVisual> = {
  closed: {
    iconKey: 'discussion-closed',
    iconTone: 'neutral',
    stateLabel: 'Closed',
    stateTone: 'neutral',
  },
  open: {
    iconKey: 'discussion-open',
    iconTone: 'emerald',
    stateLabel: 'Open',
    stateTone: 'emerald',
  },
  merged: {
    iconKey: 'discussion-open',
    iconTone: 'emerald',
    stateLabel: 'Discussion',
    stateTone: 'emerald',
  },
  draft: {
    iconKey: 'discussion-open',
    iconTone: 'emerald',
    stateLabel: 'Discussion',
    stateTone: 'emerald',
  },
  unknown: {
    iconKey: 'discussion-open',
    iconTone: 'emerald',
    stateLabel: 'Discussion',
    stateTone: 'emerald',
  },
}

function resolveStateVisual(kind: SubjectKind, state: EnrichedState): StateVisual {
  if (kind === 'pull_request')
    return PR_STATE_VISUALS[state]
  if (kind === 'issue')
    return ISSUE_STATE_VISUALS[state]
  if (kind === 'discussion')
    return DISCUSSION_STATE_VISUALS[state]
  return STATIC_KIND_VISUALS[kind] ?? { iconKey: 'bell', iconTone: 'neutral' }
}

function mapReviewDecision(decision: ReviewDecision | undefined): PreviewReviewModel | undefined {
  if (decision === 'APPROVED')
    return { label: 'Approved', tone: 'emerald' }
  if (decision === 'CHANGES_REQUESTED')
    return { label: 'Changes requested', tone: 'red' }
  if (decision === 'REVIEW_REQUIRED')
    return { label: 'Review required', tone: 'amber' }
  return undefined
}

function sanitizeImageUrl(url: string | undefined): string | undefined {
  if (!url)
    return undefined
  return url.startsWith('https://')
    ? url
    : undefined
}

export function buildPreviewCardModel(
  item: NotificationItem,
  summary: ThreadSummary | null,
  loading: boolean,
  theme: 'light' | 'dark',
  now = Date.now(),
): PreviewCardModel {
  const effectiveState = summary?.state ?? item.enrichment?.state ?? 'unknown'
  const visual = resolveStateVisual(item.subjectKind, effectiveState)
  const reasonMeta = REASON_META[item.reason] ?? REASON_META.unknown
  const author = summary?.author ?? item.enrichment?.author
  const commentCount = summary?.commentCount ?? item.enrichment?.commentCount

  const labels: PreviewLabelModel[] = (summary?.labels ?? []).slice(0, 5).map((label) => {
    const style = formatLabelColors(label.color, theme)
    return {
      name: label.name,
      ...style,
    }
  })

  const latestComment: PreviewLatestCommentModel | undefined = summary?.latestComment
    ? {
        authorLogin: summary.latestComment.author?.login,
        authorAvatarUrl: sanitizeImageUrl(summary.latestComment.author?.avatarUrl),
        relativeTime: summary.latestComment.createdAt
          ? formatRelativeTime(summary.latestComment.createdAt, now)
          : undefined,
        bodyExcerpt: summary.latestComment.bodyExcerpt,
      }
    : undefined

  return {
    theme,
    repoFullName: item.repoFullName,
    subjectNumber: resolveSubjectNumber(item),
    title: item.title,
    iconKey: visual.iconKey,
    iconTone: visual.iconTone,
    stateLabel: visual.stateLabel,
    stateTone: visual.stateTone,
    reasonLabel: reasonMeta.hidden ? undefined : reasonMeta.label,
    relativeTime: formatRelativeTime(item.updatedAt, now),
    unread: item.unread,
    pinned: item.pinned,
    authorLogin: author?.login,
    authorAvatarUrl: sanitizeImageUrl(author?.avatarUrl),
    createdRelativeTime: summary?.createdAt
      ? formatRelativeTime(summary.createdAt, now)
      : undefined,
    commentCount,
    labels,
    bodyExcerpt: summary?.bodyExcerpt,
    additions: summary?.additions,
    deletions: summary?.deletions,
    changedFiles: summary?.changedFiles,
    review: mapReviewDecision(summary?.reviewDecision),
    headRefName: summary?.headRefName,
    baseRefName: summary?.baseRefName,
    latestComment,
    loading,
  }
}

const OCTICON_PATHS: Record<PreviewIconKey, string> = {
  'pr-open': '<path d="M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177L9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354ZM3.75 2.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm0 9.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm8.25.75a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Z"/>',
  'pr-draft': '<path d="M3.25 1A2.25 2.25 0 0 1 4 5.372v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.251 2.251 0 0 1 3.25 1Zm9.5 14a2.25 2.25 0 1 1 0-4.5 2.25 2.25 0 0 1 0 4.5ZM2.5 3.25a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0ZM3.25 12a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm9.5 0a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5ZM14 7.5a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 0 1 2.5 0Zm0-4.25a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 0 1 2.5 0Z"/>',
  'pr-merged': '<path d="M5.45 5.154A4.25 4.25 0 0 0 9.25 7.5h1.378a2.251 2.251 0 1 1 0 1.5H9.25A5.734 5.734 0 0 1 5 7.123v3.505a2.25 2.25 0 1 1-1.5 0V5.372a2.25 2.25 0 1 1 1.95-.218ZM4.25 13.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm8.5-4.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5ZM5 3.25a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Z"/>',
  'pr-closed': '<path d="M3.25 1A2.25 2.25 0 0 1 4 5.372v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.251 2.251 0 0 1 3.25 1Zm9.5 5.5a.75.75 0 0 1 .75.75v3.378a2.251 2.251 0 1 1-1.5 0V7.25a.75.75 0 0 1 .75-.75Zm-2.03-5.28a.75.75 0 0 1 1.06 0l.97.97.97-.97a.749.749 0 0 1 1.275.326.749.749 0 0 1-.215.734l-.97.97.97.97a.749.749 0 0 1-.326 1.275.749.749 0 0 1-.734-.215l-.97-.97-.97.97a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042l.97-.97-.97-.97a.75.75 0 0 1 0-1.06ZM3.25 2.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm0 9.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm9.5 0a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z"/>',
  'issue-open': '<path d="M8 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z"/><path d="M8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0ZM1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 0 0-13 0Z"/>',
  'issue-closed': '<path d="M11.28 6.78a.75.75 0 0 0-1.06-1.06L7.25 8.69 5.78 7.22a.75.75 0 0 0-1.06 1.06l2 2a.75.75 0 0 0 1.06 0l3.5-3.5Z"/><path d="M16 8A8 8 0 1 1 0 8a8 8 0 0 1 16 0Zm-1.5 0a6.5 6.5 0 1 0-13 0 6.5 6.5 0 0 0 13 0Z"/>',
  'discussion-open': '<path d="M1.75 1h8.5c.966 0 1.75.784 1.75 1.75v5.5A1.75 1.75 0 0 1 10.25 10H7.061l-2.574 2.573A1.458 1.458 0 0 1 2 11.543V10h-.25A1.75 1.75 0 0 1 0 8.25v-5.5C0 1.784.784 1 1.75 1ZM1.5 2.75v5.5c0 .138.112.25.25.25h1a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h3.5a.25.25 0 0 0 .25-.25v-5.5a.25.25 0 0 0-.25-.25h-8.5a.25.25 0 0 0-.25.25Zm13 2a.25.25 0 0 0-.25-.25h-.5a.75.75 0 0 1 0-1.5h.5c.966 0 1.75.784 1.75 1.75v5.5A1.75 1.75 0 0 1 14.25 12H14v1.543a1.458 1.458 0 0 1-2.487 1.03L9.22 12.28a.749.749 0 0 1 .326-1.275.749.749 0 0 1 .734.215l2.22 2.22v-2.19a.75.75 0 0 1 .75-.75h1a.25.25 0 0 0 .25-.25Z"/>',
  'discussion-closed': '<path d="M1.75 1h8.5c.966 0 1.75.784 1.75 1.75v5.5A1.75 1.75 0 0 1 10.25 10H7.061l-2.574 2.573A1.458 1.458 0 0 1 2 11.543V10h-.25A1.75 1.75 0 0 1 0 8.25v-5.5C0 1.784.784 1 1.75 1ZM1.5 2.75v5.5c0 .138.112.25.25.25h1a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h3.5a.25.25 0 0 0 .25-.25v-5.5a.25.25 0 0 0-.25-.25h-8.5a.25.25 0 0 0-.25.25Z"/>',
  'release': '<path d="M1 7.775V2.75C1 1.784 1.784 1 2.75 1h5.025c.464 0 .91.184 1.238.513l6.25 6.25a1.75 1.75 0 0 1 0 2.474l-5.026 5.026a1.75 1.75 0 0 1-2.474 0l-6.25-6.25A1.752 1.752 0 0 1 1 7.775Zm1.5 0c0 .066.026.13.073.177l6.25 6.25a.25.25 0 0 0 .354 0l5.025-5.025a.25.25 0 0 0 0-.354l-6.25-6.25a.25.25 0 0 0-.177-.073H2.75a.25.25 0 0 0-.25.25ZM6 5a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z"/>',
  'commit': '<path d="M11.93 8.5a4.002 4.002 0 0 1-7.86 0H.75a.75.75 0 0 1 0-1.5h3.32a4.002 4.002 0 0 1 7.86 0h3.32a.75.75 0 0 1 0 1.5Zm-1.43-.75a2.5 2.5 0 1 0-5 0 2.5 2.5 0 0 0 5 0Z"/>',
  'check-suite': '<path d="M0 1.75C0 .784.784 0 1.75 0h3.5C6.216 0 7 .784 7 1.75v3.5A1.75 1.75 0 0 1 5.25 7H4v4a1 1 0 0 0 1 1h4v-1.25C9 9.784 9.784 9 10.75 9h3.5c.966 0 1.75.784 1.75 1.75v3.5A1.75 1.75 0 0 1 14.25 16h-3.5A1.75 1.75 0 0 1 9 14.25v-.75H5A2.5 2.5 0 0 1 2.5 11V7h-.75A1.75 1.75 0 0 1 0 5.25Zm1.75-.25a.25.25 0 0 0-.25.25v3.5c0 .138.112.25.25.25h3.5a.25.25 0 0 0 .25-.25v-3.5a.25.25 0 0 0-.25-.25Zm9 9a.25.25 0 0 0-.25.25v3.5c0 .138.112.25.25.25h3.5a.25.25 0 0 0 .25-.25v-3.5a.25.25 0 0 0-.25-.25Z"/>',
  'security': '<path d="M7.467.133a1.748 1.748 0 0 1 1.066 0l5.25 1.68A1.75 1.75 0 0 1 15 3.48V7c0 1.566-.32 3.182-1.303 4.682-.983 1.498-2.585 2.813-5.032 3.855a1.697 1.697 0 0 1-1.33 0c-2.447-1.042-4.049-2.357-5.032-3.855C1.32 10.182 1 8.566 1 7V3.48a1.75 1.75 0 0 1 1.217-1.667Zm.61 1.429a.25.25 0 0 0-.153 0l-5.25 1.68a.25.25 0 0 0-.174.238V7c0 1.358.275 2.666 1.057 3.86.784 1.194 2.121 2.34 4.366 3.297a.196.196 0 0 0 .154 0c2.245-.956 3.582-2.104 4.366-3.298C13.225 9.666 13.5 8.36 13.5 7V3.48a.251.251 0 0 0-.174-.237l-5.25-1.68Z"/>',
  'bell': '<path d="M8 16a2 2 0 0 0 1.985-1.75c.017-.137-.097-.25-.235-.25h-3.5c-.138 0-.252.113-.235.25A2 2 0 0 0 8 16ZM3 5a5 5 0 0 1 10 0v2.947c0 .05.015.098.042.139l1.703 2.555A1.519 1.519 0 0 1 13.482 13H2.518a1.516 1.516 0 0 1-1.263-2.36l1.703-2.554A.255.255 0 0 0 3 7.947Zm5-3.5A3.5 3.5 0 0 0 4.5 5v2.947c0 .346-.102.683-.294.97l-1.703 2.556a.017.017 0 0 0-.003.01l.001.006c0 .002.002.004.004.006l.006.004.007.001h10.964l.007-.001.006-.004.004-.006.001-.007a.017.017 0 0 0-.003-.01l-1.703-2.554a1.745 1.745 0 0 1-.294-.97V5A3.5 3.5 0 0 0 8 1.5Z"/>',
}

export function buildPreviewOverlayHtml(): string {
  const iconPathsJson = JSON.stringify(OCTICON_PATHS)
  const lightShadow = formatPreviewCardShadow('light')
  const darkShadow = formatPreviewCardShadow('dark')
  return `<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="UTF-8">
<style>
  :root {
    --card-bg: #ffffff;
    --card-border: rgba(24, 24, 27, 0.11);
    --card-shadow: ${lightShadow};
    --text-primary: #171717;
    --text-secondary: #525252;
    --text-muted: #636363;
    --divider: rgba(24, 24, 27, 0.08);
    --pill-bg: rgba(115, 115, 115, 0.1);
    --comment-bg: rgba(24, 24, 27, 0.03);
    --comment-border: rgba(24, 24, 27, 0.14);
    --skeleton-base: rgba(115, 115, 115, 0.12);
    --skeleton-shine: rgba(115, 115, 115, 0.22);
    --tone-emerald: #047857;
    --tone-emerald-bg: rgba(16, 185, 129, 0.12);
    --tone-purple: #6d28d9;
    --tone-purple-bg: rgba(139, 92, 246, 0.13);
    --tone-red: #b91c1c;
    --tone-red-bg: rgba(239, 68, 68, 0.12);
    --tone-sky: #0369a1;
    --tone-sky-bg: rgba(14, 165, 233, 0.12);
    --tone-amber: #b45309;
    --tone-amber-bg: rgba(245, 158, 11, 0.14);
    --tone-neutral: #525252;
    --tone-neutral-bg: rgba(115, 115, 115, 0.12);
  }
  html[data-theme="dark"] {
    --card-bg: #161b22;
    --card-border: rgba(240, 246, 252, 0.12);
    --card-shadow: ${darkShadow};
    --text-primary: #f0f6fc;
    --text-secondary: #b1bac4;
    --text-muted: #9ca3af;
    --divider: rgba(240, 246, 252, 0.08);
    --pill-bg: rgba(139, 148, 158, 0.15);
    --comment-bg: rgba(240, 246, 252, 0.04);
    --comment-border: rgba(240, 246, 252, 0.16);
    --skeleton-base: rgba(139, 148, 158, 0.14);
    --skeleton-shine: rgba(139, 148, 158, 0.28);
    --tone-emerald: #3fb950;
    --tone-emerald-bg: rgba(63, 185, 80, 0.15);
    --tone-purple: #bc8cff;
    --tone-purple-bg: rgba(163, 113, 247, 0.17);
    --tone-red: #ff7b72;
    --tone-red-bg: rgba(248, 81, 73, 0.15);
    --tone-sky: #58a6ff;
    --tone-sky-bg: rgba(88, 166, 255, 0.15);
    --tone-amber: #d29922;
    --tone-amber-bg: rgba(210, 153, 34, 0.16);
    --tone-neutral: #9ca3af;
    --tone-neutral-bg: rgba(139, 148, 158, 0.16);
  }
  * { box-sizing: border-box; }
  html, body {
    width: 100%;
    height: 100%;
    margin: 0;
    padding: 0;
    background: transparent !important;
    color-scheme: normal;
    overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
    font-size: 12.5px;
    line-height: 1.45;
    color: var(--text-primary);
    -webkit-font-smoothing: antialiased;
    user-select: none;
    pointer-events: none;
  }
  #root {
    display: inline-block;
  }
  .card {
    background: var(--card-bg);
    border: 1px solid var(--card-border);
    border-radius: 11px;
    box-shadow: var(--card-shadow);
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    overflow: hidden;
  }
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 11.5px;
    color: var(--text-muted);
  }
  .header-left {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .state-icon {
    width: 14px;
    height: 14px;
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .state-icon svg {
    width: 14px;
    height: 14px;
    fill: currentColor;
  }
  .repo {
    font-weight: 500;
    color: var(--text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .number {
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }
  .header-right {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .unread-dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: var(--tone-sky);
    flex-shrink: 0;
  }
  .time {
    font-size: 11px;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 600;
    line-height: 1.45;
    white-space: nowrap;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px 6px;
    border-radius: 5px;
    font-size: 10.5px;
    font-weight: 500;
    line-height: 1.45;
    background: var(--pill-bg);
    color: var(--text-secondary);
    white-space: nowrap;
  }
  .title {
    margin: 0;
    font-size: 13.5px;
    font-weight: 600;
    line-height: 1.35;
    color: var(--text-primary);
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
    word-break: break-word;
  }
  .meta-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
    color: var(--text-muted);
  }
  .author {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--text-secondary);
    font-weight: 500;
    min-width: 0;
  }
  .avatar {
    width: 16px;
    height: 16px;
    border-radius: 999px;
    object-fit: cover;
    flex-shrink: 0;
    background: var(--pill-bg);
  }
  .avatar-fallback {
    width: 16px;
    height: 16px;
    border-radius: 999px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 9.5px;
    font-weight: 600;
    text-transform: uppercase;
    background: var(--pill-bg);
    color: var(--text-secondary);
    flex-shrink: 0;
  }
  .pr-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
    padding-top: 6px;
    border-top: 1px solid var(--divider);
    font-size: 11px;
  }
  .diff-stats {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 11px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .diff-add { color: var(--tone-emerald); }
  .diff-del { color: var(--tone-red); }
  .diff-files { color: var(--text-muted); font-family: inherit; font-weight: 500; }
  .branch-row {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    max-width: 100%;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 10.5px;
    color: var(--text-muted);
  }
  .branch-name {
    background: var(--pill-bg);
    color: var(--text-secondary);
    padding: 0 5px;
    border-radius: 4px;
    max-width: 145px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .labels {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .label-pill {
    display: inline-flex;
    align-items: center;
    padding: 1px 7px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 500;
    line-height: 1.4;
    border: 1px solid transparent;
    max-width: 150px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .body {
    margin: 0;
    padding-top: 6px;
    border-top: 1px solid var(--divider);
    font-size: 12px;
    line-height: 1.48;
    color: var(--text-secondary);
    white-space: pre-line;
    display: -webkit-box;
    -webkit-line-clamp: 5;
    -webkit-box-orient: vertical;
    overflow: hidden;
    word-break: break-word;
  }
  .comment-box {
    background: var(--comment-bg);
    border-left: 2px solid var(--comment-border);
    border-radius: 0 6px 6px 0;
    padding: 6px 8px;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .comment-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    font-size: 10.5px;
    color: var(--text-muted);
  }
  .comment-author {
    font-weight: 600;
    color: var(--text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .comment-body {
    margin: 0;
    font-size: 11.5px;
    line-height: 1.4;
    color: var(--text-secondary);
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
    word-break: break-word;
  }
  .skeleton-group {
    padding-top: 6px;
    border-top: 1px solid var(--divider);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .skeleton-line {
    height: 10px;
    border-radius: 5px;
    background: linear-gradient(90deg, var(--skeleton-base) 25%, var(--skeleton-shine) 50%, var(--skeleton-base) 75%);
    background-size: 200% 100%;
    animation: shimmer 1.25s ease-in-out infinite;
  }
  @keyframes shimmer {
    0% { background-position: 200% 0; }
    100% { background-position: -200% 0; }
  }
  @media (prefers-reduced-motion: reduce) {
    .skeleton-line {
      animation: none;
      background: var(--skeleton-base);
    }
  }
  .tone-emerald { color: var(--tone-emerald); }
  .tone-purple { color: var(--tone-purple); }
  .tone-red { color: var(--tone-red); }
  .tone-sky { color: var(--tone-sky); }
  .tone-amber { color: var(--tone-amber); }
  .tone-neutral { color: var(--tone-neutral); }
  .badge-emerald { color: var(--tone-emerald); background: var(--tone-emerald-bg); }
  .badge-purple { color: var(--tone-purple); background: var(--tone-purple-bg); }
  .badge-red { color: var(--tone-red); background: var(--tone-red-bg); }
  .badge-sky { color: var(--tone-sky); background: var(--tone-sky-bg); }
  .badge-amber { color: var(--tone-amber); background: var(--tone-amber-bg); }
  .badge-neutral { color: var(--tone-neutral); background: var(--tone-neutral-bg); }
</style>
</head>
<body>
<div id="root"><article id="card" class="card"></article></div>
<script>
(() => {
  const ICONS = ${iconPathsJson};
  const root = document.getElementById('root');
  const card = document.getElementById('card');

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function makeAvatar(login, url) {
    const fallback = el('span', 'avatar-fallback', (login || '?').slice(0, 1));
    if (!url) return fallback;
    const img = document.createElement('img');
    img.className = 'avatar';
    img.referrerPolicy = 'no-referrer';
    img.alt = login || '';
    img.src = url;
    img.onerror = () => img.replaceWith(fallback);
    return img;
  }

  function renderHeader(model) {
    const header = el('div', 'header');
    const left = el('div', 'header-left');
    const iconWrap = el('span', 'state-icon tone-' + model.iconTone);
    const svgPath = ICONS[model.iconKey] || ICONS.bell;
    iconWrap.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true">' + svgPath + '</svg>';
    left.appendChild(iconWrap);
    left.appendChild(el('span', 'repo', model.repoFullName));
    if (model.subjectNumber) left.appendChild(el('span', 'number', '#' + model.subjectNumber));
    header.appendChild(left);

    const right = el('div', 'header-right');
    if (model.unread) right.appendChild(el('span', 'unread-dot'));
    if (model.stateLabel && model.stateTone) {
      right.appendChild(el('span', 'badge badge-' + model.stateTone, model.stateLabel));
    }
    if (model.relativeTime) right.appendChild(el('span', 'time', model.relativeTime));
    header.appendChild(right);
    return header;
  }

  function renderMetaRow(model) {
    const meta = el('div', 'meta-row');
    if (model.authorLogin) {
      const author = el('span', 'author');
      author.appendChild(makeAvatar(model.authorLogin, model.authorAvatarUrl));
      author.appendChild(el('span', '', model.authorLogin));
      meta.appendChild(author);
    }
    if (model.createdRelativeTime) {
      meta.appendChild(el('span', 'time', 'opened ' + model.createdRelativeTime));
    }
    if (model.reasonLabel) meta.appendChild(el('span', 'pill', model.reasonLabel));
    if (model.pinned) meta.appendChild(el('span', 'badge badge-amber', 'pinned'));
    if (typeof model.commentCount === 'number' && model.commentCount > 0) {
      meta.appendChild(el('span', 'pill', model.commentCount + (model.commentCount === 1 ? ' comment' : ' comments')));
    }
    return meta.childNodes.length > 0 ? meta : null;
  }

  function renderPrBar(model) {
    const hasDiff = typeof model.additions === 'number' || typeof model.deletions === 'number';
    const hasBranch = Boolean(model.headRefName && model.baseRefName);
    if (!hasDiff && !model.review && !hasBranch) return null;

    const bar = el('div', 'pr-bar');
    if (hasDiff) {
      const diff = el('span', 'diff-stats');
      if (typeof model.additions === 'number') diff.appendChild(el('span', 'diff-add', '+' + model.additions));
      if (typeof model.deletions === 'number') diff.appendChild(el('span', 'diff-del', '-' + model.deletions));
      if (typeof model.changedFiles === 'number') {
        diff.appendChild(el('span', 'diff-files', '· ' + model.changedFiles + (model.changedFiles === 1 ? ' file' : ' files')));
      }
      bar.appendChild(diff);
    }
    if (model.review) {
      bar.appendChild(el('span', 'badge badge-' + model.review.tone, model.review.label));
    }
    if (hasBranch) {
      const branch = el('div', 'branch-row');
      branch.appendChild(el('span', 'branch-name', model.headRefName));
      branch.appendChild(el('span', '', '→'));
      branch.appendChild(el('span', 'branch-name', model.baseRefName));
      bar.appendChild(branch);
    }
    return bar;
  }

  function renderLabels(model) {
    if (!model.labels || model.labels.length === 0) return null;
    const row = el('div', 'labels');
    for (const label of model.labels) {
      const pill = el('span', 'label-pill', label.name);
      pill.style.background = label.background;
      pill.style.borderColor = label.border;
      pill.style.color = label.color;
      row.appendChild(pill);
    }
    return row;
  }

  function renderLatestComment(comment) {
    const box = el('div', 'comment-box');
    const head = el('div', 'comment-header');
    head.appendChild(el('span', 'comment-author', comment.authorLogin ? 'Latest · @' + comment.authorLogin : 'Latest comment'));
    if (comment.relativeTime) head.appendChild(el('span', 'time', comment.relativeTime));
    box.appendChild(head);
    box.appendChild(el('p', 'comment-body', comment.bodyExcerpt));
    return box;
  }

  function renderSkeleton() {
    const group = el('div', 'skeleton-group');
    for (const width of ['92%', '78%', '56%']) {
      const line = el('div', 'skeleton-line');
      line.style.width = width;
      group.appendChild(line);
    }
    return group;
  }

  window.__renderPreview = (model, cardWidth, padding) => {
    document.documentElement.dataset.theme = model.theme === 'dark' ? 'dark' : 'light';
    root.style.padding = padding.top + 'px ' + padding.right + 'px ' + padding.bottom + 'px ' + padding.left + 'px';
    card.style.width = cardWidth + 'px';
    card.replaceChildren();

    card.appendChild(renderHeader(model));
    card.appendChild(el('h3', 'title', model.title));

    const meta = renderMetaRow(model);
    if (meta) card.appendChild(meta);

    const prBar = renderPrBar(model);
    if (prBar) card.appendChild(prBar);

    const labels = renderLabels(model);
    if (labels) card.appendChild(labels);

    if (model.bodyExcerpt) {
      card.appendChild(el('p', 'body', model.bodyExcerpt));
    }
    if (model.latestComment) {
      card.appendChild(renderLatestComment(model.latestComment));
    }
    if (model.loading) {
      card.appendChild(renderSkeleton());
    }

    return Math.ceil(card.getBoundingClientRect().height || card.scrollHeight || 160);
  };
})();
</script>
</body>
</html>`
}
