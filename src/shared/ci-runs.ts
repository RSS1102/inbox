import type { AppSettings, BranchHeadInfo, NotificationItem, RuleMatch } from './types'
import { CI_HEAD_SKEW_BUFFER_MS } from './constants'
import { getUpdatedAtMs } from './filter'

export interface ParsedCiRunTitle {
  workflowName: string
  status: string
  branch: string
}

interface CiRunGroupEntry {
  item: NotificationItem
  parsed: ParsedCiRunTitle
  updatedAtMs: number
}

const BRANCH_SUFFIX = ' branch'
const FOR_MARKER = ' for '
const WORKFLOW_RUN_MARKER = 'workflow run '
const WHITESPACE_RE = /\s/
const COMMIT_SHA_PATH_RE = /\/commits?\/([0-9a-f]{7,40})(?:\/|$)/i

export function isCiActivityNotification(
  item: Pick<NotificationItem, 'reason' | 'subjectKind'>,
): boolean {
  return item.reason === 'ci_activity' || item.subjectKind === 'check_suite'
}

export function getBranchHeadCacheKey(repoFullName: string, branch: string): string {
  return `${repoFullName.toLowerCase()}#branch#${branch}`
}

export function parseCiRunTitle(title: string): ParsedCiRunTitle | null {
  const trimmed = title.trim()
  const lower = trimmed.toLowerCase()
  if (!lower.endsWith(BRANCH_SUFFIX))
    return null

  const beforeBranchEnd = trimmed.length - BRANCH_SUFFIX.length
  const forIndex = lower.lastIndexOf(FOR_MARKER, beforeBranchEnd)
  if (forIndex < 0)
    return null

  const branch = trimmed.slice(forIndex + FOR_MARKER.length, beforeBranchEnd).trim()
  if (!branch || WHITESPACE_RE.test(branch))
    return null

  const beforeForLower = lower.slice(0, forIndex)
  const markerIndex = beforeForLower.lastIndexOf(WORKFLOW_RUN_MARKER)
  if (markerIndex < 0)
    return null
  if (markerIndex > 0 && !WHITESPACE_RE.test(trimmed[markerIndex - 1]))
    return null

  const workflowName = trimmed.slice(0, markerIndex).trim()
  const status = trimmed.slice(markerIndex + WORKFLOW_RUN_MARKER.length, forIndex).trim().toLowerCase()
  if (!status)
    return null

  return {
    workflowName,
    status,
    branch,
  }
}

function extractCommitShaFromUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl)
    return null
  try {
    const { pathname } = new URL(rawUrl)
    const match = COMMIT_SHA_PATH_RE.exec(pathname)
    return match
      ? match[1].toLowerCase()
      : null
  }
  catch {
    return null
  }
}

function commitShasMatch(a: string, b: string): boolean {
  const left = a.toLowerCase()
  const right = b.toLowerCase()
  return left.startsWith(right) || right.startsWith(left)
}

export function isCiRunOutdatedForBranchHead(
  item: Pick<NotificationItem, 'updatedAt' | 'subjectUrl' | 'apiSubjectUrl'>,
  branchHead: BranchHeadInfo,
): boolean {
  const itemSha = extractCommitShaFromUrl(item.apiSubjectUrl) ?? extractCommitShaFromUrl(item.subjectUrl)
  if (itemSha && branchHead.oid)
    return !commitShasMatch(itemSha, branchHead.oid)

  const headTimestamp = branchHead.pushedDate ?? branchHead.committedDate
  const headMs = Date.parse(headTimestamp)
  const itemMs = Date.parse(item.updatedAt)
  if (Number.isNaN(headMs) || Number.isNaN(itemMs))
    return false

  return headMs - itemMs > CI_HEAD_SKEW_BUFFER_MS
}

function groupCiRuns(items: Iterable<NotificationItem>): Map<string, CiRunGroupEntry[]> {
  const groups = new Map<string, CiRunGroupEntry[]>()
  for (const item of items) {
    if (!isCiActivityNotification(item))
      continue
    const parsed = parseCiRunTitle(item.title)
    if (!parsed)
      continue
    const groupKey = `${item.repoFullName.toLowerCase()}\0${parsed.workflowName.toLowerCase()}\0${parsed.branch}`
    const entry: CiRunGroupEntry = {
      item,
      parsed,
      updatedAtMs: getUpdatedAtMs(item),
    }
    const list = groups.get(groupKey)
    if (list)
      list.push(entry)
    else
      groups.set(groupKey, [entry])
  }
  return groups
}

function findLatestUpdatedMs(entries: CiRunGroupEntry[]): number {
  let latest = Number.NEGATIVE_INFINITY
  for (const entry of entries) {
    if (!Number.isNaN(entry.updatedAtMs) && entry.updatedAtMs > latest)
      latest = entry.updatedAtMs
  }
  return latest
}

function collectGroupOutdatedMatches(
  entries: CiRunGroupEntry[],
  branchHeads: ReadonlyMap<string, BranchHeadInfo> | undefined,
  matches: Map<string, RuleMatch>,
): void {
  const latestMs = entries.length >= 2
    ? findLatestUpdatedMs(entries)
    : Number.NEGATIVE_INFINITY

  for (const { item, parsed, updatedAtMs } of entries) {
    if (item.pinned)
      continue

    if (entries.length >= 2 && Number.isFinite(latestMs) && !Number.isNaN(updatedAtMs) && updatedAtMs < latestMs) {
      matches.set(item.id, {
        ruleId: 'preset:outdated-ci',
        ruleName: `Superseded CI run (${parsed.branch})`,
        action: 'markDone',
      })
      continue
    }

    const branchHead = branchHeads?.get(getBranchHeadCacheKey(item.repoFullName, parsed.branch))
    if (branchHead && isCiRunOutdatedForBranchHead(item, branchHead)) {
      matches.set(item.id, {
        ruleId: 'preset:outdated-ci',
        ruleName: `Outdated CI run (${parsed.branch})`,
        action: 'markDone',
      })
    }
  }
}

export function evaluateOutdatedCiRuns(
  items: Iterable<NotificationItem>,
  settings: AppSettings,
  branchHeads?: ReadonlyMap<string, BranchHeadInfo>,
): Map<string, RuleMatch> {
  const matches = new Map<string, RuleMatch>()
  if (!settings.autoDismissEnabled || !settings.presets.outdatedCi)
    return matches

  for (const entries of groupCiRuns(items).values())
    collectGroupOutdatedMatches(entries, branchHeads, matches)

  return matches
}
