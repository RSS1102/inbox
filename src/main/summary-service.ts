// @env node
import type {
  ActorInfo,
  AuthorAssociation,
  EnrichedState,
  NotificationItem,
  ReviewDecision,
  SubjectKind,
  ThreadLabel,
  ThreadLatestComment,
  ThreadSummary,
} from '../shared/types'
import type { RateLimitSnapshot } from './github-client'
import {
  APP_IDENTIFIER,
  RATE_LIMIT_CRITICAL_THRESHOLD,
  SUMMARY_INACCESSIBLE_TTL_MS,
  SUMMARY_MEMORY_CACHE_MAX,
} from '../shared/constants'
import {
  getSummaryCacheKey,
  getSummaryVersionedKey,
  isSummaryCacheFresh,
  truncateSummaryText,
} from '../shared/hover-preview'
import { resolveSubjectNumber } from '../shared/url'

const GITHUB_GRAPHQL_URL = 'https://api.github.com/graphql'
const SUMMARY_FETCH_TIMEOUT_MS = 8_000
const DEFAULT_RATE_LIMIT_BACKOFF_MS = 60_000
const BODY_EXCERPT_MAX_CHARS = 360
const COMMENT_EXCERPT_MAX_CHARS = 180
const RATE_LIMIT_TEXT_RE = /rate limit|abuse detection/i
const INACCESSIBLE_ERROR_TYPES = new Set(['FORBIDDEN', 'NOT_FOUND', 'SAML'])
const SAML_MESSAGE_RE = /saml|sso|not accessible|could not resolve to a/i
const VALID_REVIEW_DECISIONS: ReadonlySet<string> = new Set([
  'APPROVED',
  'CHANGES_REQUESTED',
  'REVIEW_REQUIRED',
])
const VALID_AUTHOR_ASSOCIATIONS: ReadonlySet<string> = new Set([
  'OWNER',
  'MEMBER',
  'COLLABORATOR',
  'CONTRIBUTOR',
  'FIRST_TIME_CONTRIBUTOR',
  'FIRST_TIMER',
  'MANNEQUIN',
  'NONE',
])

const PR_SUMMARY_QUERY = `query ($owner: String!, $name: String!, $number: Int!) {
  rateLimit { limit remaining resetAt cost }
  repository(owner: $owner, name: $name) {
    thread: pullRequest(number: $number) {
      state
      isDraft
      createdAt
      updatedAt
      bodyText
      author { __typename login avatarUrl(size: 64) }
      authorAssociation
      labels(first: 5) { nodes { name color } }
      comments(last: 1) {
        totalCount
        nodes {
          author { __typename login avatarUrl(size: 40) }
          bodyText
          createdAt
        }
      }
      additions
      deletions
      changedFiles
      reviewDecision
      headRefName
      baseRefName
    }
  }
}`

const ISSUE_SUMMARY_QUERY = `query ($owner: String!, $name: String!, $number: Int!) {
  rateLimit { limit remaining resetAt cost }
  repository(owner: $owner, name: $name) {
    thread: issue(number: $number) {
      state
      createdAt
      updatedAt
      bodyText
      author { __typename login avatarUrl(size: 64) }
      authorAssociation
      labels(first: 5) { nodes { name color } }
      comments(last: 1) {
        totalCount
        nodes {
          author { __typename login avatarUrl(size: 40) }
          bodyText
          createdAt
        }
      }
    }
  }
}`

const DISCUSSION_SUMMARY_QUERY = `query ($owner: String!, $name: String!, $number: Int!) {
  rateLimit { limit remaining resetAt cost }
  repository(owner: $owner, name: $name) {
    thread: discussion(number: $number) {
      closed
      createdAt
      updatedAt
      bodyText
      author { __typename login avatarUrl(size: 64) }
      authorAssociation
      labels(first: 5) { nodes { name color } }
      comments(last: 1) {
        totalCount
        nodes {
          author { __typename login avatarUrl(size: 40) }
          bodyText
          createdAt
        }
      }
    }
  }
}`

interface GraphQLActorNode {
  __typename?: string
  login?: string
  avatarUrl?: string
}

interface GraphQLLabelNode {
  name?: string
  color?: string
}

interface GraphQLCommentNode {
  author?: GraphQLActorNode | null
  bodyText?: string | null
  createdAt?: string
}

interface GraphQLRateLimitNode {
  limit?: number
  remaining?: number
  resetAt?: string
  cost?: number
}

interface GraphQLSummaryThreadNode {
  state?: string
  isDraft?: boolean
  closed?: boolean
  createdAt?: string
  updatedAt?: string
  bodyText?: string | null
  author?: GraphQLActorNode | null
  authorAssociation?: string | null
  labels?: { nodes?: Array<GraphQLLabelNode | null> } | null
  comments?: {
    totalCount?: number
    nodes?: Array<GraphQLCommentNode | null>
  } | null
  additions?: number
  deletions?: number
  changedFiles?: number
  reviewDecision?: string | null
  headRefName?: string | null
  baseRefName?: string | null
}

export interface GraphQLSummaryData {
  rateLimit?: GraphQLRateLimitNode | null
  repository?: {
    thread?: GraphQLSummaryThreadNode | null
  } | null
}

interface GraphQLErrorEntry {
  type?: string
  message?: string
}

interface GraphQLSummaryPayload {
  data?: GraphQLSummaryData | null
  errors?: GraphQLErrorEntry[]
}

export interface SummaryGraphQLRequest {
  query: string
  variables: {
    owner: string
    name: string
    number: number
  }
}

export interface SummaryCacheStore {
  getThreadSummary: (cacheKey: string) => ThreadSummary | null
  setThreadSummary: (cacheKey: string, summary: ThreadSummary) => void
}

export interface SummaryServiceOptions {
  store: SummaryCacheStore
  getExternalRateLimits?: () => RateLimitSnapshot | undefined
  fetch?: typeof globalThis.fetch
  now?: () => number
  maxMemoryEntries?: number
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

function mapThreadState(node: GraphQLSummaryThreadNode, subjectKind: SubjectKind): EnrichedState {
  if (subjectKind === 'discussion')
    return node.closed ? 'closed' : 'open'
  if (node.state === 'MERGED')
    return 'merged'
  if (node.state === 'CLOSED')
    return 'closed'
  if (node.state === 'OPEN')
    return node.isDraft ? 'draft' : 'open'
  return 'unknown'
}

function parseLabels(nodes: Array<GraphQLLabelNode | null> | undefined): ThreadLabel[] {
  if (!nodes || nodes.length === 0)
    return []
  const labels: ThreadLabel[] = []
  for (const node of nodes) {
    if (!node?.name)
      continue
    labels.push({
      name: node.name,
      color: node.color ?? '6e7681',
    })
  }
  return labels
}

function parseLatestComment(nodes: Array<GraphQLCommentNode | null> | undefined): ThreadLatestComment | undefined {
  if (!nodes || nodes.length === 0)
    return undefined
  const last = nodes[nodes.length - 1]
  if (!last)
    return undefined
  const bodyExcerpt = truncateSummaryText(last.bodyText, COMMENT_EXCERPT_MAX_CHARS)
  if (!bodyExcerpt)
    return undefined
  return {
    author: toActorInfo(last.author),
    bodyExcerpt,
    createdAt: last.createdAt ?? '',
  }
}

function parseReviewDecision(raw: string | null | undefined): ReviewDecision | undefined {
  if (!raw || !VALID_REVIEW_DECISIONS.has(raw))
    return undefined
  return raw as ReviewDecision
}

function parseAuthorAssociation(raw: string | null | undefined): AuthorAssociation | undefined {
  if (!raw || !VALID_AUTHOR_ASSOCIATIONS.has(raw))
    return undefined
  return raw as AuthorAssociation
}

export function buildSummaryGraphQLRequest(
  item: Pick<NotificationItem, 'repoOwner' | 'repoName' | 'subjectKind' | 'subjectNumber' | 'subjectUrl' | 'apiSubjectUrl'>,
): SummaryGraphQLRequest | null {
  if (item.subjectKind !== 'pull_request' && item.subjectKind !== 'issue' && item.subjectKind !== 'discussion')
    return null
  const owner = item.repoOwner.trim()
  const name = item.repoName.trim()
  const number = resolveSubjectNumber(item)
  if (!owner || !name || !number)
    return null

  const query = item.subjectKind === 'pull_request'
    ? PR_SUMMARY_QUERY
    : item.subjectKind === 'discussion'
      ? DISCUSSION_SUMMARY_QUERY
      : ISSUE_SUMMARY_QUERY

  return {
    query,
    variables: { owner, name, number },
  }
}

export function parseSummaryGraphQLResponse(
  data: GraphQLSummaryData | null | undefined,
  subjectKind: SubjectKind,
  itemUpdatedAt: string,
  now = Date.now(),
): ThreadSummary | null {
  const node = data?.repository?.thread
  if (!node)
    return null

  const summary: ThreadSummary = {
    state: mapThreadState(node, subjectKind),
    author: toActorInfo(node.author),
    createdAt: node.createdAt,
    updatedAt: itemUpdatedAt,
    bodyExcerpt: truncateSummaryText(node.bodyText, BODY_EXCERPT_MAX_CHARS),
    labels: parseLabels(node.labels?.nodes),
    commentCount: typeof node.comments?.totalCount === 'number'
      ? node.comments.totalCount
      : 0,
    latestComment: parseLatestComment(node.comments?.nodes),
    fetchedAt: now,
  }

  const authorAssociation = parseAuthorAssociation(node.authorAssociation)
  if (authorAssociation)
    summary.authorAssociation = authorAssociation

  if (subjectKind === 'pull_request') {
    if (typeof node.additions === 'number')
      summary.additions = node.additions
    if (typeof node.deletions === 'number')
      summary.deletions = node.deletions
    if (typeof node.changedFiles === 'number')
      summary.changedFiles = node.changedFiles
    summary.reviewDecision = parseReviewDecision(node.reviewDecision)
    if (node.headRefName)
      summary.headRefName = node.headRefName
    if (node.baseRefName)
      summary.baseRefName = node.baseRefName
  }

  return summary
}

function isRateLimitedBudget(snapshot: RateLimitSnapshot | undefined, now: number): boolean {
  if (!snapshot)
    return false
  if (snapshot.rateLimitedUntil && snapshot.rateLimitedUntil > now)
    return true
  const gql = snapshot.graphql
  return Boolean(
    gql
    && gql.remaining !== undefined
    && gql.remaining <= RATE_LIMIT_CRITICAL_THRESHOLD
    && (!gql.resetAt || gql.resetAt > now),
  )
}

function hasRateLimitErrors(errors: GraphQLErrorEntry[] | undefined): boolean {
  if (!errors || errors.length === 0)
    return false
  return errors.some(err => err.type === 'RATE_LIMITED' || RATE_LIMIT_TEXT_RE.test(err.message ?? ''))
}

function hasInaccessibleErrors(errors: GraphQLErrorEntry[] | undefined): boolean {
  if (!errors || errors.length === 0)
    return false
  return errors.some(err =>
    (err.type !== undefined && INACCESSIBLE_ERROR_TYPES.has(err.type))
    || SAML_MESSAGE_RE.test(err.message ?? ''),
  )
}

function parseHeaderResetMs(headers: Headers, now: number): number | undefined {
  const retryAfter = headers.get('retry-after')
  if (retryAfter) {
    const seconds = Number.parseInt(retryAfter, 10)
    if (!Number.isNaN(seconds) && seconds > 0)
      return now + seconds * 1000
  }
  const reset = headers.get('x-ratelimit-reset')
  if (reset) {
    const epochSeconds = Number.parseInt(reset, 10)
    if (!Number.isNaN(epochSeconds) && epochSeconds > 0)
      return epochSeconds * 1000
  }
  return undefined
}

export class SummaryService {
  private token: string | null = null
  private readonly memoryCache = new Map<string, ThreadSummary>()
  private readonly mergedCache = new Map<string, ThreadSummary>()
  private readonly inaccessibleUntil = new Map<string, number>()
  private readonly inFlight = new Map<string, Promise<ThreadSummary | null>>()
  private readonly localRateLimits: RateLimitSnapshot = {}
  private readonly maxMemoryEntries: number
  private readonly fetchImpl: typeof globalThis.fetch
  private readonly now: () => number

  constructor(private readonly options: SummaryServiceOptions) {
    this.maxMemoryEntries = options.maxMemoryEntries ?? SUMMARY_MEMORY_CACHE_MAX
    this.fetchImpl = options.fetch ?? globalThis.fetch
    this.now = options.now ?? (() => Date.now())
  }

  setToken(token: string | null): void {
    if (this.token !== token) {
      this.token = token
      this.inaccessibleUntil.clear()
    }
  }

  getCachedSummary(item: NotificationItem): ThreadSummary | null {
    const baseKey = getSummaryCacheKey(item)
    if (!baseKey)
      return null

    const currentTime = this.now()

    const permanentMerged = this.mergedCache.get(baseKey)
    if (permanentMerged) {
      this.touchLru(this.mergedCache, baseKey, permanentMerged)
      return permanentMerged
    }

    const versionedKey = getSummaryVersionedKey(baseKey, item.updatedAt)
    const memHit = this.memoryCache.get(versionedKey)
    if (memHit && isSummaryCacheFresh(memHit, item.updatedAt, currentTime)) {
      this.touchLru(this.memoryCache, versionedKey, memHit)
      return memHit
    }
    if (memHit)
      this.memoryCache.delete(versionedKey)

    const diskHit = this.options.store.getThreadSummary(baseKey)
    if (diskHit && isSummaryCacheFresh(diskHit, item.updatedAt, currentTime)) {
      this.rememberInMemory(baseKey, item.updatedAt, diskHit)
      return diskHit
    }

    return null
  }

  canFetchSummary(item: NotificationItem): boolean {
    if (!this.token)
      return false
    const baseKey = getSummaryCacheKey(item)
    if (!baseKey)
      return false
    const currentTime = this.now()
    if (this.isRateLimited(currentTime))
      return false
    if (this.isInaccessible(baseKey, currentTime))
      return false
    return true
  }

  async fetchSummary(item: NotificationItem): Promise<ThreadSummary | null> {
    const cached = this.getCachedSummary(item)
    if (cached)
      return cached

    const baseKey = getSummaryCacheKey(item)
    if (!baseKey || !this.canFetchSummary(item))
      return null

    const request = buildSummaryGraphQLRequest(item)
    if (!request)
      return null

    const versionedKey = getSummaryVersionedKey(baseKey, item.updatedAt)
    const existing = this.inFlight.get(versionedKey)
    if (existing)
      return existing

    const task = this.executeFetch(baseKey, item, request)
      .finally(() => {
        if (this.inFlight.get(versionedKey) === task)
          this.inFlight.delete(versionedKey)
      })

    this.inFlight.set(versionedKey, task)
    return task
  }

  private async executeFetch(
    baseKey: string,
    item: NotificationItem,
    request: SummaryGraphQLRequest,
  ): Promise<ThreadSummary | null> {
    const token = this.token
    if (!token)
      return null

    try {
      const response = await this.fetchImpl(GITHUB_GRAPHQL_URL, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Accept': 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'User-Agent': APP_IDENTIFIER,
        },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(SUMMARY_FETCH_TIMEOUT_MS),
      })

      const currentTime = this.now()
      this.recordResponseHeaders(response.headers, currentTime)

      if (!response.ok) {
        this.handleHttpErrorStatus(baseKey, response.status, response.headers, currentTime)
        return null
      }

      const payload = await response.json() as GraphQLSummaryPayload | undefined
      this.recordGraphQLRateLimit(payload?.data?.rateLimit)

      if (hasRateLimitErrors(payload?.errors)) {
        const resetAt = this.localRateLimits.graphql?.resetAt ?? (currentTime + DEFAULT_RATE_LIMIT_BACKOFF_MS)
        this.localRateLimits.rateLimitedUntil = Math.max(this.localRateLimits.rateLimitedUntil ?? 0, resetAt)
        return null
      }

      const summary = parseSummaryGraphQLResponse(payload?.data, item.subjectKind, item.updatedAt, currentTime)
      if (!summary) {
        if (hasInaccessibleErrors(payload?.errors))
          this.inaccessibleUntil.set(baseKey, currentTime + SUMMARY_INACCESSIBLE_TTL_MS)
        return null
      }

      this.rememberInMemory(baseKey, item.updatedAt, summary)
      this.options.store.setThreadSummary(baseKey, summary)
      return summary
    }
    catch {
      return null
    }
  }

  private handleHttpErrorStatus(baseKey: string, status: number, headers: Headers, now: number): void {
    const remainingHeader = headers.get('x-ratelimit-remaining')
    const isRateLimitStatus = status === 429
      || (status === 403 && (remainingHeader === '0' || headers.has('retry-after')))

    if (isRateLimitStatus) {
      const resetAt = parseHeaderResetMs(headers, now) ?? (now + DEFAULT_RATE_LIMIT_BACKOFF_MS)
      this.localRateLimits.rateLimitedUntil = Math.max(this.localRateLimits.rateLimitedUntil ?? 0, resetAt)
      return
    }

    if (status === 403 || status === 404)
      this.inaccessibleUntil.set(baseKey, now + SUMMARY_INACCESSIBLE_TTL_MS)
  }

  private recordResponseHeaders(headers: Headers, now: number): void {
    const remainingRaw = headers.get('x-ratelimit-remaining')
    const limitRaw = headers.get('x-ratelimit-limit')
    const resetAt = parseHeaderResetMs(headers, now)
    if (remainingRaw === null && resetAt === undefined)
      return

    const remaining = remainingRaw !== null
      ? Number.parseInt(remainingRaw, 10)
      : Number.NaN
    const limit = limitRaw !== null
      ? Number.parseInt(limitRaw, 10)
      : Number.NaN
    this.localRateLimits.graphql = {
      limit: Number.isNaN(limit)
        ? this.localRateLimits.graphql?.limit
        : limit,
      remaining: Number.isNaN(remaining)
        ? this.localRateLimits.graphql?.remaining
        : remaining,
      resetAt: resetAt ?? this.localRateLimits.graphql?.resetAt,
    }
  }

  private recordGraphQLRateLimit(node: GraphQLRateLimitNode | null | undefined): void {
    if (!node)
      return
    const resetMs = node.resetAt
      ? Date.parse(node.resetAt)
      : Number.NaN
    this.localRateLimits.graphql = {
      limit: node.limit ?? this.localRateLimits.graphql?.limit,
      remaining: node.remaining ?? this.localRateLimits.graphql?.remaining,
      resetAt: Number.isNaN(resetMs)
        ? this.localRateLimits.graphql?.resetAt
        : resetMs,
    }
  }

  private isRateLimited(now: number): boolean {
    if (isRateLimitedBudget(this.localRateLimits, now))
      return true
    return isRateLimitedBudget(this.options.getExternalRateLimits?.(), now)
  }

  private isInaccessible(baseKey: string, now: number): boolean {
    const until = this.inaccessibleUntil.get(baseKey)
    if (until === undefined)
      return false
    if (until > now)
      return true
    this.inaccessibleUntil.delete(baseKey)
    return false
  }

  private rememberInMemory(baseKey: string, updatedAt: string, summary: ThreadSummary): void {
    if (summary.state === 'merged') {
      this.touchLru(this.mergedCache, baseKey, summary)
      return
    }
    this.touchLru(this.memoryCache, getSummaryVersionedKey(baseKey, updatedAt), summary)
  }

  private touchLru(map: Map<string, ThreadSummary>, key: string, value: ThreadSummary): void {
    if (map.has(key))
      map.delete(key)
    map.set(key, value)
    if (map.size > this.maxMemoryEntries) {
      const oldest = map.keys().next().value
      if (oldest !== undefined)
        map.delete(oldest)
    }
  }
}
