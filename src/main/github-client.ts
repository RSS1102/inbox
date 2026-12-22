// @env node
import type { Cursor, FetchLike, Notification as ForgeNotification, RateLimit } from 'forges'
import type { GitHubProvider } from 'forges/github'
import type {
  ActorInfo,
  ApprovalStatus,
  BranchHeadInfo,
  EnrichedState,
  NotificationItem,
  NotificationReason,
  ReactionCounts,
  SubjectKind,
  ThreadEnrichment,
} from '../shared/types'
import {
  AuthenticationRequiredError,
  ForbiddenError,
  InsufficientScopeError,
  NotFoundError,
  RateLimitedError,
  TokenRevokedError,
} from 'forges'
import { github } from 'forges/github'
import { getBranchHeadCacheKey } from '../shared/ci-runs'
import { GRAPHQL_BATCH_SIZE, RATE_LIMIT_CRITICAL_THRESHOLD } from '../shared/constants'
import { resolveRepoAvatarUrl } from '../shared/filter'
import { extractRateLimitResetAt, isRateLimitError } from '../shared/rate-limit'
import { extractWorkflowRunRef, resolveNotificationWebUrl } from '../shared/url'

const INACCESSIBLE_CACHE_TTL_MS = 1000 * 60 * 15
const SECONDARY_RATE_LIMIT_RE = /secondary rate limit|abuse detection/i
const DEFAULT_RATE_LIMIT_BACKOFF_MS = 1000 * 60

interface RateLimitBudget {
  limit?: number
  remaining?: number
  resetAt?: number
}

export interface RateLimitSnapshot {
  core?: RateLimitBudget
  graphql?: RateLimitBudget
  rateLimitedUntil?: number
}

export interface ListNotificationsOptions {
  force?: boolean
  etag?: string
  shouldStopAfterPage?: (pageItems: NotificationItem[], page: number) => boolean
  onPage?: (items: NotificationItem[], page: number) => void
}

export interface ListNotificationsResult {
  items: NotificationItem[]
  throttled: boolean
  notModified?: boolean
  partial?: boolean
  etag?: string
  nextPollAt?: string
}

export interface ViewerInfo {
  login: string
  avatarUrl?: string
}

export interface BranchHeadTarget {
  repoOwner: string
  repoName: string
  repoFullName: string
  branch: string
}

export interface GitHubGateway {
  getViewer: () => Promise<ViewerInfo>
  listAllNotifications: (options?: ListNotificationsOptions) => Promise<ListNotificationsResult>
  enrichThreads: (items: NotificationItem[]) => Promise<Map<string, ThreadEnrichment>>
  fetchBranchHeads?: (targets: BranchHeadTarget[]) => Promise<Map<string, BranchHeadInfo>>
  markRead: (id: string) => Promise<void>
  markDone: (id: string) => Promise<void>
  unsubscribe: (id: string) => Promise<void>
  getRateLimitSnapshot?: () => RateLimitSnapshot
  resolveRateLimitResetAt?: (error: unknown) => Promise<number | undefined>
}

interface GitHubRateLimitBucket {
  limit?: number
  remaining?: number
  reset?: number
}

interface GitHubRateLimitResponse {
  resources?: Record<string, GitHubRateLimitBucket | undefined>
  rate?: GitHubRateLimitBucket
}

interface GitHubWorkflowRunPayload {
  status?: string | null
  conclusion?: string | null
  html_url?: string | null
}

interface RawGitHubNotification {
  repository?: {
    full_name?: string
    owner?: {
      login?: string
      avatar_url?: string
    }
    name?: string
  }
  subject?: {
    type?: string
    url?: string | null
    latest_comment_url?: string | null
  }
}

interface GraphQLActorNode {
  __typename?: string
  login?: string
  avatarUrl?: string
}

interface GraphQLReactionGroup {
  content: string
  reactors: { totalCount: number }
}

interface GraphQLThreadNode {
  state?: string
  isDraft?: boolean
  closed?: boolean
  url?: string
  author?: GraphQLActorNode | null
  participants?: { nodes?: Array<GraphQLActorNode | null> }
  reactionGroups?: GraphQLReactionGroup[]
}

interface GraphQLRateLimitNode {
  limit?: number
  remaining?: number
  resetAt?: string
  cost?: number
}

type GraphQLRepoThreadsResult = Record<string, GraphQLThreadNode | null | undefined>

export interface GraphQLEnrichmentData {
  rateLimit?: GraphQLRateLimitNode | null
  [repoAlias: string]: GraphQLRepoThreadsResult | GraphQLRateLimitNode | null | undefined
}

interface GraphQLErrorEntry {
  type?: string
  message?: string
  path?: Array<string | number>
}

interface GraphQLRefTargetNode {
  oid?: string
  committedDate?: string
  pushedDate?: string | null
}

interface GraphQLRefNode {
  target?: GraphQLRefTargetNode | null
}

type GraphQLRepoRefsResult = Record<string, GraphQLRefNode | null | undefined>

export interface GraphQLBranchHeadsData {
  rateLimit?: GraphQLRateLimitNode | null
  [repoAlias: string]: GraphQLRepoRefsResult | GraphQLRateLimitNode | null | undefined
}

interface GraphQLRawPayload<TData = GraphQLEnrichmentData> {
  data?: TData | null
  errors?: GraphQLErrorEntry[]
}

interface GraphQLAliasCacheEntry {
  repoAlias: string
  cacheKey: string
}

export interface EnrichmentAliasEntry extends GraphQLAliasCacheEntry {
  threadAlias: string
  item: NotificationItem
}

export interface BranchHeadAliasEntry extends GraphQLAliasCacheEntry {
  branchAlias: string
}

interface ExtractedSubjectInfo {
  repoOwner: string
  repoName: string
  subjectKind: SubjectKind
  subjectNumber?: number
  commitSha?: string
  releaseTag?: string
}

const VALID_REASONS: ReadonlySet<string> = new Set([
  'access_requested',
  'approval_requested',
  'assigned',
  'author',
  'ci_activity',
  'comment',
  'followed',
  'invitation',
  'manual',
  'mention',
  'merge_blocked',
  'review_requested',
  'review_submitted',
  'security_alert',
  'starred',
  'state_change',
  'subscribed',
  'team_mention',
  'unknown',
])

const REACTION_FIELD_MAP: Record<string, keyof ReactionCounts> = {
  THUMBS_UP: 'thumbsUp',
  THUMBS_DOWN: 'thumbsDown',
  LAUGH: 'laugh',
  HOORAY: 'hooray',
  CONFUSED: 'confused',
  HEART: 'heart',
  ROCKET: 'rocket',
  EYES: 'eyes',
}

const WAITING_WORKFLOW_RUN_STATUSES: ReadonlySet<string> = new Set([
  'waiting',
  'action_required',
])

function isGraphQLThreadSubject(
  item: Pick<NotificationItem, 'subjectKind' | 'subjectNumber'>,
): boolean {
  return Boolean(
    item.subjectNumber
    && (item.subjectKind === 'issue' || item.subjectKind === 'pull_request' || item.subjectKind === 'discussion'),
  )
}

export function parseWorkflowRunApprovalStatus(
  payload: GitHubWorkflowRunPayload | null | undefined,
): ApprovalStatus | null {
  const status = typeof payload?.status === 'string'
    ? payload.status.trim().toLowerCase()
    : ''
  if (!status)
    return null
  return WAITING_WORKFLOW_RUN_STATUSES.has(status)
    ? 'waiting'
    : 'resolved'
}

export function getEnrichmentCacheKey(
  item: Pick<NotificationItem, 'repoFullName' | 'subjectKind' | 'subjectNumber'>
    & Partial<Pick<NotificationItem, 'reason' | 'subjectUrl' | 'apiSubjectUrl'>>,
): string | null {
  if (isGraphQLThreadSubject(item))
    return `${item.repoFullName.toLowerCase()}#${item.subjectKind}#${item.subjectNumber}`
  if (item.reason === 'approval_requested') {
    const runRef = extractWorkflowRunRef(item)
    if (runRef)
      return `${runRef.owner.toLowerCase()}/${runRef.repo.toLowerCase()}#workflow_run#${runRef.runId}`
  }
  return null
}

function normalizeReason(reason: string): NotificationReason {
  if (reason === 'assign')
    return 'assigned'
  return VALID_REASONS.has(reason)
    ? (reason as NotificationReason)
    : 'unknown'
}

function extractSubjectInfo(
  subject: ForgeNotification['subject'],
  fallbackOwner: string,
  fallbackName: string,
): ExtractedSubjectInfo {
  if (subject.type === 'thread') {
    const parsedNum = subject.thread.number
      ? Number.parseInt(subject.thread.number, 10)
      : Number.NaN
    return {
      repoOwner: subject.thread.repo.owner || fallbackOwner,
      repoName: subject.thread.repo.name || fallbackName,
      subjectKind: subject.thread.kind,
      subjectNumber: Number.isNaN(parsedNum)
        ? undefined
        : parsedNum,
    }
  }
  if (subject.type === 'commit') {
    return {
      repoOwner: subject.commit.repo.owner || fallbackOwner,
      repoName: subject.commit.repo.name || fallbackName,
      subjectKind: 'commit',
      commitSha: subject.commit.sha,
    }
  }
  if (subject.type === 'release') {
    return {
      repoOwner: subject.release.repo.owner || fallbackOwner,
      repoName: subject.release.repo.name || fallbackName,
      subjectKind: 'release',
      releaseTag: subject.release.tag,
    }
  }
  if (subject.type === 'security_alert') {
    return {
      repoOwner: subject.alert.repo.owner || fallbackOwner,
      repoName: subject.alert.repo.name || fallbackName,
      subjectKind: 'security_alert',
    }
  }
  if (subject.type === 'repo') {
    return {
      repoOwner: subject.repo.owner || fallbackOwner,
      repoName: subject.repo.name || fallbackName,
      subjectKind: 'repo',
    }
  }
  if (subject.type === 'other') {
    return {
      repoOwner: subject.repo?.owner || fallbackOwner,
      repoName: subject.repo?.name || fallbackName,
      subjectKind: subject.typeRaw === 'CheckSuite'
        ? 'check_suite'
        : 'other',
    }
  }
  return {
    repoOwner: fallbackOwner,
    repoName: fallbackName,
    subjectKind: 'other',
  }
}

function mapForgeNotification(notification: ForgeNotification, pinnedIds: ReadonlySet<string>): NotificationItem {
  const raw = (notification.raw ?? {}) as RawGitHubNotification
  const [slugOwner = '', slugName = ''] = (raw.repository?.full_name ?? '').split('/')
  const fallbackOwner = raw.repository?.owner?.login || slugOwner
  const fallbackName = raw.repository?.name || slugName

  const info = extractSubjectInfo(notification.subject, fallbackOwner, fallbackName)
  const repoFullName = info.repoOwner && info.repoName
    ? `${info.repoOwner}/${info.repoName}`
    : (raw.repository?.full_name ?? 'github')
  const apiSubjectUrl = raw.subject?.url ?? notification.url
  const latestCommentUrl = raw.subject?.latest_comment_url ?? undefined
  const subjectUrl = resolveNotificationWebUrl({
    repoOwner: info.repoOwner,
    repoName: info.repoName,
    subjectKind: info.subjectKind,
    subjectNumber: info.subjectNumber,
    apiUrl: apiSubjectUrl ?? undefined,
    commitSha: info.commitSha,
    releaseTag: info.releaseTag,
  })

  return {
    id: notification.ref.id,
    repoOwner: info.repoOwner,
    repoName: info.repoName,
    repoFullName,
    repoOwnerAvatarUrl: resolveRepoAvatarUrl(info.repoOwner, raw.repository?.owner?.avatar_url),
    title: notification.title,
    reason: normalizeReason(notification.reason),
    unread: notification.unread,
    subjectKind: info.subjectKind,
    subjectNumber: info.subjectNumber,
    subjectUrl,
    apiSubjectUrl: apiSubjectUrl ?? undefined,
    latestCommentUrl: latestCommentUrl ?? undefined,
    updatedAt: notification.updatedAt.toISOString(),
    lastReadAt: notification.lastReadAt?.toISOString(),
    pinned: pinnedIds.has(notification.ref.id),
  }
}

function toActorInfo(node: GraphQLActorNode | null | undefined): ActorInfo | undefined {
  if (!node?.login)
    return undefined
  const isBot = node.__typename === 'Bot'
    || node.login.endsWith('[bot]')
    || node.login === 'renovate'
    || node.login === 'dependabot'
  return {
    login: node.login,
    avatarUrl: node.avatarUrl,
    isBot,
  }
}

function toReactionCounts(groups: GraphQLReactionGroup[] | undefined): ReactionCounts | undefined {
  if (!groups || groups.length === 0)
    return undefined

  const counts: ReactionCounts = {
    thumbsUp: 0,
    thumbsDown: 0,
    laugh: 0,
    hooray: 0,
    confused: 0,
    heart: 0,
    rocket: 0,
    eyes: 0,
  }

  for (const group of groups) {
    const key = REACTION_FIELD_MAP[group.content]
    if (key)
      counts[key] = group.reactors?.totalCount ?? 0
  }

  return counts
}

function mapIssueOrPrState(node: GraphQLThreadNode): EnrichedState {
  if (node.state === 'MERGED')
    return 'merged'
  if (node.state === 'CLOSED')
    return 'closed'
  if (node.state === 'OPEN')
    return node.isDraft ? 'draft' : 'open'
  return 'unknown'
}

function collectParticipants(author: ActorInfo | undefined, nodes: Array<GraphQLActorNode | null> | undefined): ActorInfo[] {
  const participants: ActorInfo[] = []
  const seen = new Set<string>()
  if (author) {
    participants.push(author)
    seen.add(author.login.toLowerCase())
  }
  for (const participant of nodes ?? []) {
    const info = toActorInfo(participant)
    if (info && !seen.has(info.login.toLowerCase())) {
      seen.add(info.login.toLowerCase())
      participants.push(info)
    }
  }
  return participants
}

function parseThreadNode(
  node: GraphQLThreadNode,
  subjectKind: SubjectKind,
  updatedAt: string,
  now: number,
): ThreadEnrichment {
  const author = toActorInfo(node.author)
  if (subjectKind === 'discussion') {
    return {
      state: node.closed ? 'closed' : 'open',
      author,
      participants: author
        ? [author]
        : [],
      reactions: toReactionCounts(node.reactionGroups),
      canonicalUrl: node.url,
      fetchedAt: now,
      updatedAt,
    }
  }

  return {
    state: mapIssueOrPrState(node),
    author,
    participants: collectParticipants(author, node.participants?.nodes),
    reactions: toReactionCounts(node.reactionGroups),
    canonicalUrl: node.url,
    fetchedAt: now,
    updatedAt,
  }
}

function buildThreadSelection(threadAlias: string, item: NotificationItem): string {
  if (item.subjectKind === 'discussion') {
    return `${threadAlias}: discussion(number: ${item.subjectNumber}) { closed url author { __typename login avatarUrl } reactionGroups { content reactors { totalCount } } }`
  }
  if (item.subjectKind === 'pull_request') {
    return `${threadAlias}: pullRequest(number: ${item.subjectNumber}) { state isDraft url author { __typename login avatarUrl } participants(first: 4) { nodes { login avatarUrl } } reactionGroups { content reactors { totalCount } } }`
  }
  return `${threadAlias}: issue(number: ${item.subjectNumber}) { state url author { __typename login avatarUrl } participants(first: 4) { nodes { login avatarUrl } } reactionGroups { content reactors { totalCount } } }`
}

export function buildEnrichmentGraphQLQuery(items: NotificationItem[]): {
  query: string
  aliasMap: Map<string, EnrichmentAliasEntry>
} {
  const aliasMap = new Map<string, EnrichmentAliasEntry>()
  const seenKeys = new Set<string>()
  const repoGroups = new Map<string, { owner: string, name: string, entries: Array<{ cacheKey: string, item: NotificationItem }> }>()

  for (const item of items) {
    if (!isGraphQLThreadSubject(item))
      continue
    const cacheKey = getEnrichmentCacheKey(item)
    if (!cacheKey || seenKeys.has(cacheKey) || !item.subjectNumber || !item.repoOwner || !item.repoName)
      continue
    seenKeys.add(cacheKey)

    const repoKey = `${item.repoOwner.toLowerCase()}/${item.repoName.toLowerCase()}`
    let group = repoGroups.get(repoKey)
    if (!group) {
      group = {
        owner: item.repoOwner,
        name: item.repoName,
        entries: [],
      }
      repoGroups.set(repoKey, group)
    }
    group.entries.push({ cacheKey, item })
  }

  const repoFragments: string[] = []
  let repoIndex = 0
  let threadIndex = 0

  for (const group of repoGroups.values()) {
    const repoAlias = `r${repoIndex++}`
    const ownerLit = JSON.stringify(group.owner)
    const nameLit = JSON.stringify(group.name)
    const threadSelections: string[] = []

    for (const { cacheKey, item } of group.entries) {
      const threadAlias = `t${threadIndex++}`
      aliasMap.set(`${repoAlias}.${threadAlias}`, {
        repoAlias,
        threadAlias,
        cacheKey,
        item,
      })
      threadSelections.push(`    ${buildThreadSelection(threadAlias, item)}`)
    }

    repoFragments.push(`  ${repoAlias}: repository(owner: ${ownerLit}, name: ${nameLit}) {\n${threadSelections.join('\n')}\n  }`)
  }

  const query = repoFragments.length > 0
    ? `query {\n  rateLimit { limit remaining resetAt cost }\n${repoFragments.join('\n')}\n}`
    : 'query {}'

  return {
    query,
    aliasMap,
  }
}

export function parseEnrichmentGraphQLResponse(
  data: GraphQLEnrichmentData,
  aliasMap: Map<string, EnrichmentAliasEntry>,
  now = Date.now(),
): Map<string, ThreadEnrichment> {
  const results = new Map<string, ThreadEnrichment>()

  for (const { repoAlias, threadAlias, cacheKey, item } of aliasMap.values()) {
    const repoNode = data[repoAlias]
    if (!repoNode || typeof repoNode !== 'object')
      continue
    const threadNode = (repoNode as GraphQLRepoThreadsResult)[threadAlias]
    if (!threadNode)
      continue
    results.set(cacheKey, parseThreadNode(threadNode, item.subjectKind, item.updatedAt, now))
  }

  return results
}

export function buildBranchHeadsGraphQLQuery(targets: BranchHeadTarget[]): {
  query: string
  aliasMap: Map<string, BranchHeadAliasEntry>
} {
  const aliasMap = new Map<string, BranchHeadAliasEntry>()
  const seenKeys = new Set<string>()
  const repoGroups = new Map<string, { owner: string, name: string, entries: Array<{ cacheKey: string, target: BranchHeadTarget }> }>()

  for (const target of targets) {
    if (!target.repoOwner || !target.repoName || !target.branch)
      continue
    const cacheKey = getBranchHeadCacheKey(target.repoFullName, target.branch)
    if (seenKeys.has(cacheKey))
      continue
    seenKeys.add(cacheKey)

    const repoKey = `${target.repoOwner.toLowerCase()}/${target.repoName.toLowerCase()}`
    let group = repoGroups.get(repoKey)
    if (!group) {
      group = {
        owner: target.repoOwner,
        name: target.repoName,
        entries: [],
      }
      repoGroups.set(repoKey, group)
    }
    group.entries.push({ cacheKey, target })
  }

  const repoFragments: string[] = []
  let repoIndex = 0
  let branchIndex = 0

  for (const group of repoGroups.values()) {
    const repoAlias = `r${repoIndex++}`
    const ownerLit = JSON.stringify(group.owner)
    const nameLit = JSON.stringify(group.name)
    const branchSelections: string[] = []

    for (const { cacheKey, target } of group.entries) {
      const branchAlias = `b${branchIndex++}`
      aliasMap.set(`${repoAlias}.${branchAlias}`, {
        repoAlias,
        branchAlias,
        cacheKey,
      })
      const refLit = JSON.stringify(`refs/heads/${target.branch}`)
      branchSelections.push(`    ${branchAlias}: ref(qualifiedName: ${refLit}) { target { ... on Commit { oid committedDate pushedDate } } }`)
    }

    repoFragments.push(`  ${repoAlias}: repository(owner: ${ownerLit}, name: ${nameLit}) {\n${branchSelections.join('\n')}\n  }`)
  }

  const query = repoFragments.length > 0
    ? `query {\n  rateLimit { limit remaining resetAt cost }\n${repoFragments.join('\n')}\n}`
    : 'query {}'

  return {
    query,
    aliasMap,
  }
}

export function parseBranchHeadsGraphQLResponse(
  data: GraphQLBranchHeadsData,
  aliasMap: Map<string, BranchHeadAliasEntry>,
  now = Date.now(),
): Map<string, BranchHeadInfo> {
  const results = new Map<string, BranchHeadInfo>()

  for (const { repoAlias, branchAlias, cacheKey } of aliasMap.values()) {
    const repoNode = data[repoAlias]
    if (!repoNode || typeof repoNode !== 'object')
      continue
    const refNode = (repoNode as GraphQLRepoRefsResult)[branchAlias]
    const target = refNode?.target
    if (!target?.oid || !target.committedDate)
      continue
    results.set(cacheKey, {
      oid: target.oid,
      committedDate: target.committedDate,
      pushedDate: target.pushedDate ?? undefined,
      fetchedAt: now,
    })
  }

  return results
}

function collectPageNotifications(
  target: Map<string, NotificationItem>,
  pageItems: ForgeNotification[],
  emptyPins: ReadonlySet<string>,
): NotificationItem[] {
  const mappedPage: NotificationItem[] = []
  for (const item of pageItems) {
    const mapped = mapForgeNotification(item, emptyPins)
    mappedPage.push(mapped)
    if (!target.has(mapped.id))
      target.set(mapped.id, mapped)
  }
  return mappedPage
}

function isRateLimitGraphQLError(errors: GraphQLErrorEntry[] | undefined): boolean {
  if (!errors || errors.length === 0)
    return false
  return errors.some(err => err.type === 'RATE_LIMITED' || SECONDARY_RATE_LIMIT_RE.test(err.message ?? ''))
}

function isFatalAuthOrRateLimitError(error: unknown): boolean {
  return error instanceof RateLimitedError
    || error instanceof AuthenticationRequiredError
    || error instanceof TokenRevokedError
}

function isInaccessibleRestError(error: unknown): boolean {
  return error instanceof NotFoundError
    || error instanceof ForbiddenError
    || error instanceof InsufficientScopeError
}

function isGraphQLRateLimitError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null)
    return false
  const record = error as { url?: unknown, message?: unknown }
  if (typeof record.url === 'string' && record.url.includes('/graphql'))
    return true
  return typeof record.message === 'string' && /\bgraphql\b/i.test(record.message)
}

function extractResetAtFromBudgets(
  budgets: readonly RateLimit[],
  preferGraphQL: boolean,
  nowMs = Date.now(),
): number | undefined {
  const exhausted = budgets.filter(b => b.remaining === 0 && b.resetAt && b.resetAt.getTime() > nowMs)
  if (exhausted.length === 0)
    return undefined

  const preferred = preferGraphQL ? 'graphql' : 'core'
  const match = exhausted.find(b => b.resource === preferred)
    ?? exhausted.find(b => !b.resource)
    ?? exhausted[0]
  return match?.resetAt?.getTime()
}

export function extractResetAtFromRateLimitResponse(
  payload: GitHubRateLimitResponse | null | undefined,
  preferGraphQL = false,
): number | undefined {
  if (!payload || typeof payload !== 'object')
    return undefined

  const resources = payload.resources
  const order = preferGraphQL
    ? ['graphql', 'core']
    : ['core', 'graphql']
  const candidates: Array<GitHubRateLimitBucket | undefined> = []

  if (resources && typeof resources === 'object') {
    for (const key of order)
      candidates.push(resources[key])
    for (const [key, bucket] of Object.entries(resources)) {
      if (!order.includes(key))
        candidates.push(bucket)
    }
  }
  candidates.push(payload.rate)

  for (const bucket of candidates) {
    if (bucket && bucket.remaining === 0 && typeof bucket.reset === 'number' && Number.isFinite(bucket.reset) && bucket.reset > 0)
      return Math.round(bucket.reset * 1000)
  }

  return undefined
}

export class ForgesGitHubClient implements GitHubGateway {
  private readonly provider: GitHubProvider
  private readonly rateLimits: RateLimitSnapshot = {}
  private readonly inaccessibleUntil = new Map<string, number>()

  constructor(token: string, options?: { fetch?: FetchLike }) {
    this.provider = github({
      auth: {
        type: 'token',
        token,
      },
      fetch: options?.fetch,
      onRateLimit: ({ rateLimit }) => {
        this.recordRateLimit(rateLimit)
      },
    })
  }

  getRateLimitSnapshot(): RateLimitSnapshot {
    return {
      core: this.rateLimits.core
        ? { ...this.rateLimits.core }
        : undefined,
      graphql: this.rateLimits.graphql
        ? { ...this.rateLimits.graphql }
        : undefined,
      rateLimitedUntil: this.rateLimits.rateLimitedUntil,
    }
  }

  private recordRateLimit(budget: RateLimit | undefined): void {
    if (!budget)
      return
    const next: RateLimitBudget = {
      limit: budget.limit,
      remaining: budget.remaining,
      resetAt: budget.resetAt?.getTime(),
    }
    if (budget.resource === 'graphql')
      this.rateLimits.graphql = next
    else if (!budget.resource || budget.resource === 'core')
      this.rateLimits.core = next
  }

  private recordGraphQLRateLimit(node: GraphQLRateLimitNode | null | undefined): void {
    if (!node)
      return
    const resetMs = node.resetAt
      ? Date.parse(node.resetAt)
      : Number.NaN
    this.rateLimits.graphql = {
      limit: node.limit ?? this.rateLimits.graphql?.limit,
      remaining: node.remaining ?? this.rateLimits.graphql?.remaining,
      resetAt: Number.isNaN(resetMs)
        ? this.rateLimits.graphql?.resetAt
        : resetMs,
    }
  }

  private recordRateLimitedError(error: unknown): void {
    if (error instanceof RateLimitedError) {
      const resetMs = error.resetAt?.getTime() ?? (Date.now() + DEFAULT_RATE_LIMIT_BACKOFF_MS)
      this.rateLimits.rateLimitedUntil = Math.max(this.rateLimits.rateLimitedUntil ?? 0, resetMs)
    }
  }

  private isBudgetExhausted(resource: 'graphql' | 'core', now = Date.now()): boolean {
    if (this.rateLimits.rateLimitedUntil && this.rateLimits.rateLimitedUntil > now)
      return true
    const budget = this.rateLimits[resource]
    return Boolean(
      budget
      && budget.remaining !== undefined
      && budget.remaining <= RATE_LIMIT_CRITICAL_THRESHOLD
      && (!budget.resetAt || budget.resetAt > now),
    )
  }

  private markAliasPathInaccessible(
    path: Array<string | number> | undefined,
    aliasMap: Map<string, GraphQLAliasCacheEntry>,
    expiresAt: number,
  ): void {
    const [repoAlias, fieldAlias] = path ?? []
    if (typeof repoAlias !== 'string')
      return
    if (typeof fieldAlias === 'string') {
      const entry = aliasMap.get(`${repoAlias}.${fieldAlias}`)
      if (entry)
        this.inaccessibleUntil.set(entry.cacheKey, expiresAt)
      return
    }
    for (const entry of aliasMap.values()) {
      if (entry.repoAlias === repoAlias)
        this.inaccessibleUntil.set(entry.cacheKey, expiresAt)
    }
  }

  private recordPartialInaccessibleErrors(
    errors: GraphQLErrorEntry[] | undefined,
    aliasMap: Map<string, GraphQLAliasCacheEntry>,
    now: number,
  ): void {
    if (!errors || errors.length === 0)
      return
    const expiresAt = now + INACCESSIBLE_CACHE_TTL_MS
    for (const err of errors) {
      if (err.type === 'NOT_FOUND' || err.type === 'FORBIDDEN')
        this.markAliasPathInaccessible(err.path, aliasMap, expiresAt)
    }
  }

  async getViewer(): Promise<ViewerInfo> {
    const me = await this.provider.users.me()
    return {
      login: me.login,
      avatarUrl: me.avatarUrl,
    }
  }

  private checkFirstPageShortCircuit(
    page: { etag?: string, nextPollAt?: Date, throttled?: boolean, notModified?: boolean, warnings?: Array<{ code: string }> },
    fallbackEtag: string | undefined,
  ): {
    etag?: string
    nextPollAt?: string
    shortCircuit?: ListNotificationsResult
  } {
    const etag = page.etag ?? fallbackEtag
    const nextPollAt = page.nextPollAt?.toISOString()
    const isThrottled = Boolean(page.throttled || page.warnings?.some(w => w.code === 'feed_throttled'))
    if (isThrottled || page.notModified) {
      return {
        etag,
        nextPollAt,
        shortCircuit: {
          items: [],
          throttled: isThrottled,
          notModified: Boolean(page.notModified),
          etag,
          nextPollAt,
        },
      }
    }
    return { etag, nextPollAt }
  }

  async listAllNotifications(options: ListNotificationsOptions = {}): Promise<ListNotificationsResult> {
    const itemsById = new Map<string, NotificationItem>()
    const emptyPins = new Set<string>()
    let cursor: Cursor | undefined = options.etag
      ? { etag: options.etag }
      : undefined
    let pageNumber = 0
    let nextPollAt: string | undefined
    let firstPageEtag: string | undefined = options.etag

    try {
      while (true) {
        const page = await this.provider.notifications.list({
          all: true,
          perPage: 50,
          cursor,
          force: pageNumber === 0
            ? options.force
            : undefined,
        }).page()

        if (pageNumber === 0) {
          const check = this.checkFirstPageShortCircuit(page, firstPageEtag)
          firstPageEtag = check.etag
          nextPollAt = check.nextPollAt
          if (check.shortCircuit)
            return check.shortCircuit
        }

        pageNumber++
        const pageMapped = collectPageNotifications(itemsById, page.items, emptyPins)
        options.onPage?.(Array.from(itemsById.values()), pageNumber)

        if (!page.cursor || page.items.length === 0)
          break

        if (options.shouldStopAfterPage?.(pageMapped, pageNumber)) {
          return {
            items: Array.from(itemsById.values()),
            throttled: false,
            partial: true,
            etag: firstPageEtag,
            nextPollAt,
          }
        }

        cursor = page.cursor
      }
    }
    catch (error) {
      this.recordRateLimitedError(error)
      throw error
    }

    return {
      items: Array.from(itemsById.values()),
      throttled: false,
      partial: false,
      etag: firstPageEtag,
      nextPollAt,
    }
  }

  private async executeGraphQLQuery<TData extends { rateLimit?: GraphQLRateLimitNode | null }>(
    query: string,
  ): Promise<{ payload: GraphQLRawPayload<TData> | undefined, now: number }> {
    const response = await this.provider.request<GraphQLRawPayload<TData>>('POST', '/graphql', {
      body: { query },
      mutates: false,
    })
    const payload = response.data
    const now = Date.now()
    this.recordGraphQLRateLimit(payload?.data?.rateLimit)

    if (isRateLimitGraphQLError(payload?.errors)) {
      const knownResetMs = this.rateLimits.graphql?.resetAt
      const backoffResetMs = knownResetMs ?? (now + DEFAULT_RATE_LIMIT_BACKOFF_MS)
      this.rateLimits.rateLimitedUntil = Math.max(this.rateLimits.rateLimitedUntil ?? 0, backoffResetMs)
      const errorMessage = payload?.errors?.map(err => err.message).filter(Boolean).join('; ')
        || 'GraphQL request failed: API rate limit exceeded'
      throw new RateLimitedError(
        `GraphQL request failed: ${errorMessage}`,
        200,
        JSON.stringify(payload?.errors ?? null).slice(0, 512),
        {
          url: 'https://api.github.com/graphql',
          method: 'POST',
          resetAt: knownResetMs !== undefined
            ? new Date(knownResetMs)
            : undefined,
        },
      )
    }

    return { payload, now }
  }

  private async fetchEnrichmentBatch(chunk: NotificationItem[]): Promise<Map<string, ThreadEnrichment>> {
    if (chunk.length === 0 || this.isBudgetExhausted('graphql'))
      return new Map()

    const { query, aliasMap } = buildEnrichmentGraphQLQuery(chunk)
    if (aliasMap.size === 0)
      return new Map()

    try {
      const { payload, now } = await this.executeGraphQLQuery<GraphQLEnrichmentData>(query)

      if (payload?.data) {
        this.recordPartialInaccessibleErrors(payload.errors, aliasMap, now)
        return parseEnrichmentGraphQLResponse(payload.data, aliasMap, now)
      }

      if (chunk.length > 1)
        return this.bisectEnrichmentBatch(chunk)
      return new Map()
    }
    catch (error) {
      this.recordRateLimitedError(error)
      if (isRateLimitError(error))
        throw error
      if (isFatalAuthOrRateLimitError(error) || chunk.length <= 1)
        return new Map()
      return this.bisectEnrichmentBatch(chunk)
    }
  }

  private async bisectEnrichmentBatch(chunk: NotificationItem[]): Promise<Map<string, ThreadEnrichment>> {
    const mid = Math.floor(chunk.length / 2)
    const left = await this.fetchEnrichmentBatch(chunk.slice(0, mid))
    if (this.isBudgetExhausted('graphql'))
      return left
    const right = await this.fetchEnrichmentBatch(chunk.slice(mid))
    for (const [key, value] of right.entries())
      left.set(key, value)
    return left
  }

  private isKeyBlockedInaccessible(key: string, now: number): boolean {
    const blockedUntil = this.inaccessibleUntil.get(key)
    if (blockedUntil === undefined)
      return false
    if (blockedUntil > now)
      return true
    this.inaccessibleUntil.delete(key)
    return false
  }

  private filterAccessible<T>(items: T[], getKey: (item: T) => string | null, now: number): T[] {
    const deduped = new Map<string, T>()
    for (const item of items) {
      const key = getKey(item)
      if (!key || deduped.has(key) || this.isKeyBlockedInaccessible(key, now))
        continue
      deduped.set(key, item)
    }
    return Array.from(deduped.values())
  }

  private async fetchApprovalRunEnrichment(
    item: NotificationItem,
    cacheKey: string,
  ): Promise<ThreadEnrichment | null> {
    const runRef = extractWorkflowRunRef(item)
    if (!runRef)
      return null

    try {
      const path = `/repos/${encodeURIComponent(runRef.owner)}/${encodeURIComponent(runRef.repo)}/actions/runs/${encodeURIComponent(runRef.runId)}`
      const response = await this.provider.request<GitHubWorkflowRunPayload>('GET', path, {
        mutates: false,
      })
      const approvalStatus = parseWorkflowRunApprovalStatus(response.data)
      if (!approvalStatus)
        return null

      return {
        state: 'unknown',
        participants: [],
        canonicalUrl: typeof response.data?.html_url === 'string'
          ? response.data.html_url
          : undefined,
        approvalStatus,
        fetchedAt: Date.now(),
        updatedAt: item.updatedAt,
      }
    }
    catch (error) {
      this.recordRateLimitedError(error)
      if (isRateLimitError(error))
        throw error
      if (isInaccessibleRestError(error))
        this.inaccessibleUntil.set(cacheKey, Date.now() + INACCESSIBLE_CACHE_TTL_MS)
      return null
    }
  }

  private async enrichApprovalTargets(
    approvalTargets: Map<string, NotificationItem>,
    merged: Map<string, ThreadEnrichment>,
  ): Promise<void> {
    for (const [cacheKey, item] of approvalTargets.entries()) {
      if (this.isBudgetExhausted('core'))
        break
      const enriched = await this.fetchApprovalRunEnrichment(item, cacheKey)
      if (enriched)
        merged.set(cacheKey, enriched)
    }
  }

  async enrichThreads(items: NotificationItem[]): Promise<Map<string, ThreadEnrichment>> {
    const now = Date.now()
    const accessible = this.filterAccessible(items, item => getEnrichmentCacheKey(item), now)
    const threadTargets: NotificationItem[] = []
    const approvalTargets = new Map<string, NotificationItem>()

    for (const item of accessible) {
      if (isGraphQLThreadSubject(item)) {
        threadTargets.push(item)
      }
      else if (item.reason === 'approval_requested') {
        const key = getEnrichmentCacheKey(item)
        if (key)
          approvalTargets.set(key, item)
      }
    }

    const merged = new Map<string, ThreadEnrichment>()

    for (let i = 0; i < threadTargets.length; i += GRAPHQL_BATCH_SIZE) {
      if (this.isBudgetExhausted('graphql'))
        break
      const chunk = threadTargets.slice(i, i + GRAPHQL_BATCH_SIZE)
      const batchResult = await this.fetchEnrichmentBatch(chunk)
      for (const [key, value] of batchResult.entries())
        merged.set(key, value)
    }

    await this.enrichApprovalTargets(approvalTargets, merged)

    return merged
  }

  private async fetchBranchHeadsBatch(chunk: BranchHeadTarget[]): Promise<Map<string, BranchHeadInfo>> {
    if (chunk.length === 0 || this.isBudgetExhausted('graphql'))
      return new Map()

    const { query, aliasMap } = buildBranchHeadsGraphQLQuery(chunk)
    if (aliasMap.size === 0)
      return new Map()

    try {
      const { payload, now } = await this.executeGraphQLQuery<GraphQLBranchHeadsData>(query)
      if (payload?.data) {
        this.recordPartialInaccessibleErrors(payload.errors, aliasMap, now)
        return parseBranchHeadsGraphQLResponse(payload.data, aliasMap, now)
      }
      return new Map()
    }
    catch (error) {
      this.recordRateLimitedError(error)
      if (isRateLimitError(error))
        throw error
      return new Map()
    }
  }

  async fetchBranchHeads(targets: BranchHeadTarget[]): Promise<Map<string, BranchHeadInfo>> {
    const filtered = this.filterAccessible(
      targets,
      target => (target.repoOwner && target.repoName && target.branch
        ? getBranchHeadCacheKey(target.repoFullName, target.branch)
        : null),
      Date.now(),
    )
    const merged = new Map<string, BranchHeadInfo>()

    for (let i = 0; i < filtered.length; i += GRAPHQL_BATCH_SIZE) {
      if (this.isBudgetExhausted('graphql'))
        break
      const chunk = filtered.slice(i, i + GRAPHQL_BATCH_SIZE)
      const batchResult = await this.fetchBranchHeadsBatch(chunk)
      for (const [key, value] of batchResult.entries())
        merged.set(key, value)
    }

    return merged
  }

  async markRead(id: string): Promise<void> {
    try {
      await this.provider.notifications.markRead({
        forge: 'github',
        instance: 'github.com',
        id,
      })
    }
    catch (error) {
      this.recordRateLimitedError(error)
      throw error
    }
  }

  async markDone(id: string): Promise<void> {
    try {
      await this.provider.notifications.markDone({
        forge: 'github',
        instance: 'github.com',
        id,
      })
    }
    catch (error) {
      this.recordRateLimitedError(error)
      throw error
    }
  }

  async unsubscribe(id: string): Promise<void> {
    try {
      await this.provider.notifications.unsubscribe({
        forge: 'github',
        instance: 'github.com',
        id,
      })
    }
    catch (error) {
      this.recordRateLimitedError(error)
      throw error
    }
  }

  async resolveRateLimitResetAt(error: unknown): Promise<number | undefined> {
    const direct = extractRateLimitResetAt(error)
    if (direct !== undefined)
      return direct

    const preferGraphQL = isGraphQLRateLimitError(error)
    const fromBudgets = extractResetAtFromBudgets(this.provider.rateLimits(), preferGraphQL)
    if (fromBudgets !== undefined)
      return fromBudgets

    if (!isRateLimitError(error))
      return undefined

    try {
      const response = await this.provider.request<GitHubRateLimitResponse>('GET', '/rate_limit')
      return extractResetAtFromRateLimitResponse(response.data, preferGraphQL)
    }
    catch {
      return undefined
    }
  }
}
