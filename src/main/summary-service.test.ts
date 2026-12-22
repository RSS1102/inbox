import type { NotificationItem, ThreadSummary } from '../shared/types'
import type { RateLimitSnapshot } from './github-client'
import type { GraphQLSummaryData, SummaryCacheStore } from './summary-service'
import { describe, expect, it, vi } from 'vitest'
import { SUMMARY_INACCESSIBLE_TTL_MS, SUMMARY_TTL_MS } from '../shared/constants'
import {
  buildSummaryGraphQLRequest,
  parseSummaryGraphQLResponse,
  SummaryService,
} from './summary-service'

function makeItem(overrides: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id: 'n1',
    repoOwner: 'antfu',
    repoName: 'unocss',
    repoFullName: 'antfu/unocss',
    title: 'feat: hover summary card',
    reason: 'review_requested',
    unread: true,
    subjectKind: 'pull_request',
    subjectNumber: 42,
    subjectUrl: 'https://github.com/antfu/unocss/pull/42',
    updatedAt: '2026-12-22T10:00:00.000Z',
    pinned: false,
    ...overrides,
  }
}

function createMemoryStore(): SummaryCacheStore & { map: Map<string, ThreadSummary> } {
  const map = new Map<string, ThreadSummary>()
  return {
    map,
    getThreadSummary: key => map.get(key) ?? null,
    setThreadSummary: (key, value) => {
      map.set(key, value)
    },
  }
}

function makeJsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
    ...init,
  })
}

describe('buildSummaryGraphQLRequest', () => {
  it('builds lightweight GraphQL queries for PR, Issue, and Discussion', () => {
    const pr = buildSummaryGraphQLRequest(makeItem({ subjectKind: 'pull_request', subjectNumber: 12 }))
    expect(pr?.variables).toEqual({ owner: 'antfu', name: 'unocss', number: 12 })
    expect(pr?.query).toContain('pullRequest(number: $number)')
    expect(pr?.query).toContain('authorAssociation')
    expect(pr?.query).toContain('reviewDecision')
    expect(pr?.query).toContain('headRefName')

    const issue = buildSummaryGraphQLRequest(makeItem({ subjectKind: 'issue', subjectNumber: 88 }))
    expect(issue?.query).toContain('issue(number: $number)')
    expect(issue?.query).toContain('authorAssociation')
    expect(issue?.query).not.toContain('additions')

    const discussion = buildSummaryGraphQLRequest(makeItem({ subjectKind: 'discussion', subjectNumber: 5 }))
    expect(discussion?.query).toContain('discussion(number: $number)')
    expect(discussion?.query).toContain('authorAssociation')
    expect(discussion?.query).toContain('closed')
  })

  it('returns null for non-enrichable notification kinds', () => {
    expect(buildSummaryGraphQLRequest(makeItem({ subjectKind: 'release' }))).toBeNull()
    expect(buildSummaryGraphQLRequest(makeItem({ subjectKind: 'check_suite' }))).toBeNull()
    expect(buildSummaryGraphQLRequest(makeItem({ subjectKind: 'commit' }))).toBeNull()
  })
})

describe('parseSummaryGraphQLResponse', () => {
  it('parses PR details, labels, diff stats, branch names, body excerpt, and latest comment', () => {
    const data: GraphQLSummaryData = {
      repository: {
        thread: {
          state: 'OPEN',
          isDraft: true,
          createdAt: '2026-12-20T08:00:00.000Z',
          updatedAt: '2026-12-22T10:00:00.000Z',
          bodyText: 'Adds a transparent WebContentsView overlay above the browser pane.\n\nIncludes aggressive caching.',
          author: { __typename: 'User', login: 'antfu', avatarUrl: 'https://avatars.githubusercontent.com/u/1?s=64' },
          authorAssociation: 'OWNER',
          labels: {
            nodes: [
              { name: 'enhancement', color: 'a2eeef' },
              null,
              { name: 'ui', color: '0075ca' },
            ],
          },
          comments: {
            totalCount: 4,
            nodes: [
              {
                author: { __typename: 'User', login: 'reviewer', avatarUrl: 'https://avatars.githubusercontent.com/u/2?s=40' },
                bodyText: 'Looks super clean! Ship it.',
                createdAt: '2026-12-22T09:50:00.000Z',
              },
            ],
          },
          additions: 142,
          deletions: 28,
          changedFiles: 6,
          reviewDecision: 'APPROVED',
          headRefName: 'feat/hover-summary-card',
          baseRefName: 'main',
        },
      },
    }

    const parsed = parseSummaryGraphQLResponse(data, 'pull_request', '2026-12-22T10:00:00.000Z', 1000)
    expect(parsed).toEqual({
      state: 'draft',
      author: {
        login: 'antfu',
        avatarUrl: 'https://avatars.githubusercontent.com/u/1?s=64',
        isBot: false,
      },
      authorAssociation: 'OWNER',
      createdAt: '2026-12-20T08:00:00.000Z',
      updatedAt: '2026-12-22T10:00:00.000Z',
      bodyExcerpt: 'Adds a transparent WebContentsView overlay above the browser pane.\n\nIncludes aggressive caching.',
      labels: [
        { name: 'enhancement', color: 'a2eeef' },
        { name: 'ui', color: '0075ca' },
      ],
      commentCount: 4,
      additions: 142,
      deletions: 28,
      changedFiles: 6,
      reviewDecision: 'APPROVED',
      headRefName: 'feat/hover-summary-card',
      baseRefName: 'main',
      latestComment: {
        author: {
          login: 'reviewer',
          avatarUrl: 'https://avatars.githubusercontent.com/u/2?s=40',
          isBot: false,
        },
        bodyExcerpt: 'Looks super clean! Ship it.',
        createdAt: '2026-12-22T09:50:00.000Z',
      },
      fetchedAt: 1000,
    })
  })

  it('maps discussion closed boolean and returns null when thread is missing', () => {
    const closed = parseSummaryGraphQLResponse(
      {
        repository: {
          thread: { closed: true, bodyText: 'Resolved!' },
        },
      },
      'discussion',
      '2026-12-22T10:00:00.000Z',
      500,
    )
    expect(closed?.state).toBe('closed')
    expect(closed?.additions).toBeUndefined()

    expect(parseSummaryGraphQLResponse({
      repository: { thread: null },
    }, 'issue', '2026-12-22T10:00:00.000Z', 500)).toBeNull()
  })
})

describe('summaryService', () => {
  it('caches fetched summaries in memory and SQLite, making 0 API calls on re-hover', async () => {
    let now = 1_700_000_000_000
    const store = createMemoryStore()
    const fetchMock = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => makeJsonResponse({
      data: {
        rateLimit: {
          limit: 5000,
          remaining: 4999,
          resetAt: new Date(now + 3600_000).toISOString(),
          cost: 1,
        },
        repository: {
          thread: {
            state: 'OPEN',
            isDraft: false,
            bodyText: 'Summary body text',
            labels: { nodes: [] },
            comments: { totalCount: 1, nodes: [] },
            additions: 10,
            deletions: 2,
            changedFiles: 1,
          },
        },
      },
    }))

    const service = new SummaryService({
      store,
      fetch: fetchMock,
      now: () => now,
    })
    service.setToken('ghp_test_token')

    const item = makeItem()
    const first = await service.fetchSummary(item)
    expect(first?.state).toBe('open')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Re-hovering within TTL hits memory LRU with 0 API calls
    now += 60_000
    const second = await service.fetchSummary(item)
    expect(second?.bodyExcerpt).toBe('Summary body text')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Fresh service instance (simulating app restart) hits SQLite store with 0 API calls
    const restarted = new SummaryService({
      store,
      fetch: fetchMock,
      now: () => now,
    })
    restarted.setToken('ghp_test_token')
    expect(restarted.getCachedSummary(item)?.bodyExcerpt).toBe('Summary body text')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Updated timestamp invalidates cache for open PR
    const updatedItem = makeItem({ updatedAt: '2026-12-22T10:30:00.000Z' })
    expect(service.getCachedSummary(updatedItem)).toBeNull()
    await service.fetchSummary(updatedItem)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('caches merged PR summaries permanently across TTL and updatedAt changes', async () => {
    let now = 1_700_000_000_000
    const store = createMemoryStore()
    const fetchMock = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => makeJsonResponse({
      data: {
        repository: {
          thread: {
            state: 'MERGED',
            bodyText: 'Merged PR body',
            labels: { nodes: [] },
            comments: { totalCount: 0, nodes: [] },
          },
        },
      },
    }))

    const service = new SummaryService({
      store,
      fetch: fetchMock,
      now: () => now,
    })
    service.setToken('ghp_test_token')

    const item = makeItem()
    const first = await service.fetchSummary(item)
    expect(first?.state).toBe('merged')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    now += SUMMARY_TTL_MS * 50
    const later = await service.fetchSummary(makeItem({ updatedAt: '2026-12-25T10:00:00.000Z' }))
    expect(later?.state).toBe('merged')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('deduplicates concurrent in-flight requests for the same item', async () => {
    const store = createMemoryStore()
    let resolveFetch!: (res: Response) => void
    const fetchMock = vi.fn<typeof globalThis.fetch>().mockImplementation(() => new Promise((resolve) => {
      resolveFetch = resolve
    }))

    const service = new SummaryService({ store, fetch: fetchMock })
    service.setToken('ghp_test_token')

    const item = makeItem()
    const p1 = service.fetchSummary(item)
    const p2 = service.fetchSummary(item)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    resolveFetch(makeJsonResponse({
      data: {
        repository: {
          thread: {
            state: 'OPEN',
            bodyText: 'Deduped',
            labels: { nodes: [] },
            comments: { totalCount: 0, nodes: [] },
          },
        },
      },
    }))

    const [r1, r2] = await Promise.all([p1, p2])
    expect(r1?.bodyExcerpt).toBe('Deduped')
    expect(r2?.bodyExcerpt).toBe('Deduped')
  })

  it('respects external and local rate limits and backs off on 403/404/SAML without retries', async () => {
    let now = 1_700_000_000_000
    let externalRateLimits: RateLimitSnapshot | undefined = {
      graphql: { limit: 5000, remaining: 10, resetAt: now + 600_000 },
    }
    const store = createMemoryStore()
    const fetchMock = vi.fn<typeof globalThis.fetch>()

    const service = new SummaryService({
      store,
      getExternalRateLimits: () => externalRateLimits,
      fetch: fetchMock,
      now: () => now,
    })
    service.setToken('ghp_test_token')

    const item = makeItem()
    expect(service.canFetchSummary(item)).toBe(false)
    expect(await service.fetchSummary(item)).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()

    // Restore external budget, simulate 403 SAML/inaccessible response
    externalRateLimits = {
      graphql: { limit: 5000, remaining: 4000, resetAt: now + 600_000 },
    }
    fetchMock.mockResolvedValueOnce(makeJsonResponse({
      data: {
        repository: { thread: null },
      },
      errors: [
        { type: 'FORBIDDEN', message: 'Resource protected by organization SAML enforcement.' },
      ],
    }))

    expect(await service.fetchSummary(item)).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // Subsequent hovers during inaccessible backoff make 0 API calls
    expect(service.canFetchSummary(item)).toBe(false)
    expect(await service.fetchSummary(item)).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // After backoff expires, simulate HTTP 429 rate limit
    now += SUMMARY_INACCESSIBLE_TTL_MS + 1
    fetchMock.mockResolvedValueOnce(new Response('rate limited', {
      status: 429,
      headers: { 'retry-after': '120' },
    }))
    expect(await service.fetchSummary(item)).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(2)

    // Another item is also blocked during rate-limit backoff
    const otherItem = makeItem({ id: 'n2', subjectNumber: 99 })
    expect(service.canFetchSummary(otherItem)).toBe(false)
    expect(await service.fetchSummary(otherItem)).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('skips non-enrichable items and unauthenticated calls with 0 API calls', async () => {
    const store = createMemoryStore()
    const fetchMock = vi.fn<typeof globalThis.fetch>()
    const service = new SummaryService({ store, fetch: fetchMock })

    expect(await service.fetchSummary(makeItem())).toBeNull()
    service.setToken('ghp_test_token')
    expect(await service.fetchSummary(makeItem({ subjectKind: 'release' }))).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('evicts oldest entries from the in-memory LRU when maxMemoryEntries is exceeded', async () => {
    const store: SummaryCacheStore = {
      getThreadSummary: () => null,
      setThreadSummary: () => {},
    }
    const fetchMock = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => makeJsonResponse({
      data: {
        repository: {
          thread: {
            state: 'OPEN',
            bodyText: 'Body',
            labels: { nodes: [] },
            comments: { totalCount: 0, nodes: [] },
          },
        },
      },
    }))

    const service = new SummaryService({
      store,
      fetch: fetchMock,
      maxMemoryEntries: 2,
    })
    service.setToken('ghp_test_token')

    const item1 = makeItem({ id: 'n1', subjectNumber: 1 })
    const item2 = makeItem({ id: 'n2', subjectNumber: 2 })
    const item3 = makeItem({ id: 'n3', subjectNumber: 3 })

    await service.fetchSummary(item1)
    await service.fetchSummary(item2)
    // Touch item1 so item2 becomes the least recently used entry
    expect(service.getCachedSummary(item1)).not.toBeNull()
    await service.fetchSummary(item3)

    expect(service.getCachedSummary(item1)).not.toBeNull()
    expect(service.getCachedSummary(item3)).not.toBeNull()
    expect(service.getCachedSummary(item2)).toBeNull()
  })
})
