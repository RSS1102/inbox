// @env node
import type { Cursor, Notification as ForgeNotification, RateLimit } from 'forges'
import type { GitHubProvider } from 'forges/github'
import type {
  ActorInfo,
  EnrichedState,
  NotificationItem,
  NotificationReason,
  ReactionCounts,
  SubjectKind,
  ThreadEnrichment,
} from '../shared/types'
import { github } from 'forges/github'
import { GRAPHQL_BATCH_SIZE } from '../shared/constants'
import { resolveRepoAvatarUrl } from '../shared/filter'
import { extractRateLimitResetAt, isRateLimitError } from '../shared/rate-limit'
import { resolveNotificationWebUrl } from '../shared/url'

export interface ListNotificationsResult {
  items: NotificationItem[]
  throttled: boolean
  notModified?: boolean
  nextPollAt?: string
}

export interface ViewerInfo {
  login: string
  avatarUrl?: string
}

export interface GitHubGateway {
  getViewer: () => Promise<ViewerInfo>
  listAllNotifications: (options?: {
    force?: boolean
    onPage?: (items: NotificationItem[], page: number) => void
  }) => Promise<ListNotificationsResult>
  enrichThreads: (items: NotificationItem[]) => Promise<Map<string, ThreadEnrichment>>
  markRead: (id: string) => Promise<void>
  markDone: (id: string) => Promise<void>
  unsubscribe: (id: string) => Promise<void>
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

interface GraphQLIssueOrPrNode {
  __typename?: 'Issue' | 'PullRequest'
  state?: string
  isDraft?: boolean
  url?: string
  author?: GraphQLActorNode | null
  comments?: { totalCount: number }
  participants?: { nodes?: Array<GraphQLActorNode | null> }
  reactionGroups?: GraphQLReactionGroup[]
}

interface GraphQLDiscussionNode {
  closed?: boolean
  url?: string
  author?: GraphQLActorNode | null
  comments?: { totalCount: number }
  reactionGroups?: GraphQLReactionGroup[]
}

interface GraphQLRepoResult {
  issueOrPullRequest?: GraphQLIssueOrPrNode | null
  discussion?: GraphQLDiscussionNode | null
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

export function getEnrichmentCacheKey(item: Pick<NotificationItem, 'repoFullName' | 'subjectKind' | 'subjectNumber'>): string | null {
  if (!item.subjectNumber)
    return null
  if (item.subjectKind !== 'issue' && item.subjectKind !== 'pull_request' && item.subjectKind !== 'discussion')
    return null
  return `${item.repoFullName.toLowerCase()}#${item.subjectKind}#${item.subjectNumber}`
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

function mapIssueOrPrState(node: GraphQLIssueOrPrNode): EnrichedState {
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

function parseRepoResult(
  repoResult: GraphQLRepoResult,
  updatedAt: string,
  now: number,
): ThreadEnrichment | null {
  if (repoResult.discussion) {
    const discussion = repoResult.discussion
    const author = toActorInfo(discussion.author)
    return {
      state: discussion.closed ? 'closed' : 'open',
      author,
      participants: author
        ? [author]
        : [],
      reactions: toReactionCounts(discussion.reactionGroups),
      commentCount: discussion.comments?.totalCount,
      canonicalUrl: discussion.url,
      fetchedAt: now,
      updatedAt,
    }
  }

  const node = repoResult.issueOrPullRequest
  if (!node)
    return null

  const author = toActorInfo(node.author)
  return {
    state: mapIssueOrPrState(node),
    author,
    participants: collectParticipants(author, node.participants?.nodes),
    reactions: toReactionCounts(node.reactionGroups),
    commentCount: node.comments?.totalCount,
    canonicalUrl: node.url,
    fetchedAt: now,
    updatedAt,
  }
}

export function buildEnrichmentGraphQLQuery(items: NotificationItem[]): {
  query: string
  aliasMap: Map<string, { cacheKey: string, item: NotificationItem }>
} {
  const aliasMap = new Map<string, { cacheKey: string, item: NotificationItem }>()
  const fragments: string[] = []

  items.forEach((item, index) => {
    const cacheKey = getEnrichmentCacheKey(item)
    if (!cacheKey || !item.subjectNumber || !item.repoOwner || !item.repoName)
      return

    const alias = `n${index}`
    aliasMap.set(alias, { cacheKey, item })
    const ownerLit = JSON.stringify(item.repoOwner)
    const nameLit = JSON.stringify(item.repoName)

    if (item.subjectKind === 'discussion') {
      fragments.push(`
        ${alias}: repository(owner: ${ownerLit}, name: ${nameLit}) {
          discussion(number: ${item.subjectNumber}) {
            closed
            url
            author { __typename login avatarUrl }
            comments { totalCount }
            reactionGroups { content reactors { totalCount } }
          }
        }
      `)
    }
    else {
      fragments.push(`
        ${alias}: repository(owner: ${ownerLit}, name: ${nameLit}) {
          issueOrPullRequest(number: ${item.subjectNumber}) {
            __typename
            ... on Issue {
              state
              url
              author { __typename login avatarUrl }
              comments { totalCount }
              participants(first: 6) { nodes { login avatarUrl } }
              reactionGroups { content reactors { totalCount } }
            }
            ... on PullRequest {
              state
              isDraft
              url
              author { __typename login avatarUrl }
              comments { totalCount }
              participants(first: 6) { nodes { login avatarUrl } }
              reactionGroups { content reactors { totalCount } }
            }
          }
        }
      `)
    }
  })

  return {
    query: `query {\n${fragments.join('\n')}\n}`,
    aliasMap,
  }
}

export function parseEnrichmentGraphQLResponse(
  data: Record<string, GraphQLRepoResult | null | undefined>,
  aliasMap: Map<string, { cacheKey: string, item: NotificationItem }>,
  now = Date.now(),
): Map<string, ThreadEnrichment> {
  const results = new Map<string, ThreadEnrichment>()

  for (const [alias, { cacheKey, item }] of aliasMap.entries()) {
    const repoResult = data[alias]
    if (!repoResult)
      continue
    const parsed = parseRepoResult(repoResult, item.updatedAt, now)
    if (parsed)
      results.set(cacheKey, parsed)
  }

  return results
}

function collectUniqueNotifications(
  target: Map<string, NotificationItem>,
  pageItems: ForgeNotification[],
  emptyPins: ReadonlySet<string>,
): void {
  for (const item of pageItems) {
    const mapped = mapForgeNotification(item, emptyPins)
    if (!target.has(mapped.id))
      target.set(mapped.id, mapped)
  }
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

  constructor(token: string) {
    this.provider = github({
      auth: {
        type: 'token',
        token,
      },
    })
  }

  async getViewer(): Promise<ViewerInfo> {
    const me = await this.provider.users.me()
    return {
      login: me.login,
      avatarUrl: me.avatarUrl,
    }
  }

  async listAllNotifications(options: {
    force?: boolean
    onPage?: (items: NotificationItem[], page: number) => void
  } = {}): Promise<ListNotificationsResult> {
    const itemsById = new Map<string, NotificationItem>()
    const emptyPins = new Set<string>()
    let cursor: Cursor | undefined
    let pageNumber = 0
    let nextPollAt: string | undefined

    while (true) {
      const forceFirstPage = pageNumber === 0
        ? options.force
        : undefined
      const page = await this.provider.notifications.list({
        all: true,
        perPage: 50,
        cursor,
        force: forceFirstPage,
      }).page()

      if (pageNumber === 0) {
        if (page.nextPollAt)
          nextPollAt = page.nextPollAt.toISOString()

        const isThrottled = Boolean(page.throttled || page.warnings?.some(w => w.code === 'feed_throttled'))
        if (isThrottled || page.notModified) {
          return {
            items: [],
            throttled: isThrottled,
            notModified: Boolean(page.notModified),
            nextPollAt,
          }
        }
      }

      pageNumber++
      collectUniqueNotifications(itemsById, page.items, emptyPins)

      options.onPage?.(Array.from(itemsById.values()), pageNumber)

      if (!page.cursor || page.items.length === 0)
        break
      cursor = page.cursor
    }

    return {
      items: Array.from(itemsById.values()),
      throttled: false,
      nextPollAt,
    }
  }

  private async fetchEnrichmentBatch(chunk: NotificationItem[]): Promise<Map<string, ThreadEnrichment>> {
    const { query, aliasMap } = buildEnrichmentGraphQLQuery(chunk)
    if (aliasMap.size === 0)
      return new Map()

    try {
      const data = await this.provider.graphql<Record<string, GraphQLRepoResult | null>>(query)
      return parseEnrichmentGraphQLResponse(data, aliasMap)
    }
    catch (error) {
      if (isRateLimitError(error))
        throw error
      return this.fetchEnrichmentIndividually(chunk)
    }
  }

  private async fetchEnrichmentIndividually(chunk: NotificationItem[]): Promise<Map<string, ThreadEnrichment>> {
    const merged = new Map<string, ThreadEnrichment>()
    for (const single of chunk) {
      const { query, aliasMap } = buildEnrichmentGraphQLQuery([single])
      if (aliasMap.size === 0)
        continue
      try {
        const data = await this.provider.graphql<Record<string, GraphQLRepoResult | null>>(query)
        for (const [key, value] of parseEnrichmentGraphQLResponse(data, aliasMap).entries())
          merged.set(key, value)
      }
      catch (error) {
        if (isRateLimitError(error))
          throw error
        // Skip inaccessible or deleted threads
      }
    }
    return merged
  }

  async enrichThreads(items: NotificationItem[]): Promise<Map<string, ThreadEnrichment>> {
    const deduped = new Map<string, NotificationItem>()
    for (const item of items) {
      const key = getEnrichmentCacheKey(item)
      if (key && !deduped.has(key))
        deduped.set(key, item)
    }

    const targets = Array.from(deduped.values())
    const merged = new Map<string, ThreadEnrichment>()

    for (let i = 0; i < targets.length; i += GRAPHQL_BATCH_SIZE) {
      const chunk = targets.slice(i, i + GRAPHQL_BATCH_SIZE)
      const batchResult = await this.fetchEnrichmentBatch(chunk)
      for (const [key, value] of batchResult.entries())
        merged.set(key, value)
    }

    return merged
  }

  async markRead(id: string): Promise<void> {
    await this.provider.notifications.markRead({
      forge: 'github',
      instance: 'github.com',
      id,
    })
  }

  async markDone(id: string): Promise<void> {
    await this.provider.notifications.markDone({
      forge: 'github',
      instance: 'github.com',
      id,
    })
  }

  async unsubscribe(id: string): Promise<void> {
    await this.provider.notifications.unsubscribe({
      forge: 'github',
      instance: 'github.com',
      id,
    })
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
