import type { FetchLike } from 'forges'
import type { NotificationItem } from '../shared/types'
import { RateLimitedError } from 'forges'
import { describe, expect, it, vi } from 'vitest'
import { getBranchHeadCacheKey } from '../shared/ci-runs'
import {
  buildBranchHeadsGraphQLQuery,
  buildEnrichmentGraphQLQuery,
  extractResetAtFromRateLimitResponse,
  ForgesGitHubClient,
  getEnrichmentCacheKey,
  parseBranchHeadsGraphQLResponse,
  parseEnrichmentGraphQLResponse,
  parseWorkflowRunApprovalStatus,
} from './github-client'

function makeNotification(overrides: Partial<NotificationItem> & { id: string }): NotificationItem {
  const { id, ...rest } = overrides
  return {
    id,
    repoOwner: 'antfu',
    repoName: 'unocss',
    repoFullName: 'antfu/unocss',
    title: `Notification ${id}`,
    reason: 'subscribed',
    unread: true,
    subjectKind: 'pull_request',
    subjectNumber: 101,
    subjectUrl: 'https://github.com/antfu/unocss/pull/101',
    updatedAt: '2026-12-22T09:00:00.000Z',
    pinned: false,
    ...rest,
  }
}

function makeRawRestNotification(id: string, updatedAt: string, number: number) {
  return {
    id,
    unread: true,
    reason: 'mention',
    updated_at: updatedAt,
    last_read_at: null,
    url: `https://api.github.com/notifications/threads/${id}`,
    subject: {
      title: `Thread ${id}`,
      url: `https://api.github.com/repos/antfu/unocss/pulls/${number}`,
      latest_comment_url: null,
      type: 'PullRequest',
    },
    repository: {
      id: 1,
      name: 'unocss',
      full_name: 'antfu/unocss',
      owner: {
        login: 'antfu',
        avatar_url: 'https://avatars.githubusercontent.com/u/11247099',
      },
      html_url: 'https://github.com/antfu/unocss',
    },
  }
}

describe('github-client GraphQL enrichment', () => {
  it('groups threads by repository, deduplicates keys, skips non-enrichable kinds, and parses responses', () => {
    const items: NotificationItem[] = [
      makeNotification({
        id: '1',
        title: 'chore(deps): update vite',
        subjectKind: 'pull_request',
        subjectNumber: 101,
        subjectUrl: 'https://github.com/antfu/unocss/pull/101',
      }),
      // Duplicate thread key for PR #101 should be deduplicated
      makeNotification({
        id: '1-dup',
        title: 'Duplicate PR notification',
        subjectKind: 'pull_request',
        subjectNumber: 101,
        subjectUrl: 'https://github.com/antfu/unocss/pull/101',
      }),
      makeNotification({
        id: '2',
        title: 'Question about presetWind4',
        reason: 'comment',
        subjectKind: 'discussion',
        subjectNumber: 55,
        subjectUrl: 'https://github.com/antfu/unocss/discussions/55',
        updatedAt: '2026-12-22T08:00:00.000Z',
      }),
      makeNotification({
        id: '3',
        repoOwner: 'vitejs',
        repoName: 'vite',
        repoFullName: 'vitejs/vite',
        title: 'HMR issue',
        subjectKind: 'issue',
        subjectNumber: 88,
        subjectUrl: 'https://github.com/vitejs/vite/issues/88',
        updatedAt: '2026-12-22T07:00:00.000Z',
      }),
      // Non-enrichable release notification must be excluded
      makeNotification({
        id: '4',
        subjectKind: 'release',
        subjectNumber: undefined,
        subjectUrl: 'https://github.com/antfu/unocss/releases/tag/v1.0.0',
      }),
    ]

    const minimal = buildEnrichmentGraphQLQuery(items)
    expect(minimal.query).not.toContain('participants')
    expect(minimal.query).not.toContain('avatarUrl')
    expect(minimal.query).not.toContain('reactionGroups')
    expect(minimal.query).not.toContain(' url ')

    const { query, aliasMap } = buildEnrichmentGraphQLQuery(items, { includeReactions: true })

    // Only 2 repository lookups for 3 unique threads across 2 repos (not 3 or 4)
    expect(query.match(/repository\(/g)).toHaveLength(2)
    expect(query).toContain('rateLimit { limit remaining resetAt cost }')
    expect(query).toContain('pullRequest(number: 101)')
    expect(query).toContain('discussion(number: 55)')
    expect(query).toContain('issue(number: 88)')
    expect(query).toContain('reactionGroups { content reactors { totalCount } }')
    expect(query).not.toContain('participants')
    expect(query).not.toContain('avatarUrl')
    expect(query).not.toContain('comments { totalCount }')
    expect(aliasMap.size).toBe(3)

    const parsed = parseEnrichmentGraphQLResponse({
      rateLimit: {
        limit: 5000,
        remaining: 4990,
        resetAt: '2026-12-22T10:00:00Z',
        cost: 1,
      },
      r0: {
        t0: {
          state: 'MERGED',
          isDraft: false,
          author: { __typename: 'Bot', login: 'renovate[bot]' },
          reactionGroups: [
            {
              content: 'THUMBS_UP',
              reactors: { totalCount: 5 },
            },
            {
              content: 'HEART',
              reactors: { totalCount: 3 },
            },
          ],
        },
        t1: {
          closed: false,
          author: { __typename: 'User', login: 'octocat' },
          reactionGroups: [],
        },
      },
      r1: {
        t2: {
          state: 'CLOSED',
          author: { __typename: 'User', login: 'patak-dev' },
          reactionGroups: [],
        },
      },
    }, aliasMap, 999)

    const pr = parsed.get(getEnrichmentCacheKey(items[0])!)!
    expect(pr.state).toBe('merged')
    expect(pr.author?.isBot).toBe(true)
    expect(pr.participants).toBeUndefined()
    expect(pr.reactions?.thumbsUp).toBe(5)
    expect(pr.reactions?.heart).toBe(3)

    const disc = parsed.get(getEnrichmentCacheKey(items[2])!)!
    expect(disc.state).toBe('open')
    expect(disc.author?.login).toBe('octocat')

    const issue = parsed.get(getEnrichmentCacheKey(items[3])!)!
    expect(issue.state).toBe('closed')
    expect(issue.author?.login).toBe('patak-dev')
  })

  it('sends ETag via If-None-Match, handles 304 Not Modified, and supports early pagination stop', async () => {
    const requests: Array<{ url: string, ifNoneMatch: string | null }> = []
    let mode: 'full' | 'notModified' | 'incremental' = 'full'

    const mockFetch: FetchLike = vi.fn(async (input, init) => {
      const url = typeof input === 'string'
        ? input
        : input.toString()
      const headers = new Headers(init?.headers)
      requests.push({
        url,
        ifNoneMatch: headers.get('if-none-match'),
      })

      if (mode === 'notModified') {
        return new Response(null, {
          status: 304,
          headers: {
            'etag': '"etag-page-1"',
            'x-poll-interval': '60',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-remaining': '4999',
            'x-ratelimit-resource': 'core',
          },
        })
      }

      if (url.includes('page=2')) {
        return new Response(JSON.stringify([
          makeRawRestNotification('p2-1', '2026-12-22T08:00:00.000Z', 2),
        ]), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-remaining': '4998',
            'x-ratelimit-resource': 'core',
          },
        })
      }

      return new Response(JSON.stringify([
        makeRawRestNotification('p1-1', '2026-12-22T09:00:00.000Z', 1),
      ]), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'etag': '"etag-page-1"',
          'link': '<https://api.github.com/notifications?all=true&per_page=50&page=2>; rel="next"',
          'x-poll-interval': '60',
          'x-ratelimit-limit': '5000',
          'x-ratelimit-remaining': '4999',
          'x-ratelimit-resource': 'core',
        },
      })
    })

    const client = new ForgesGitHubClient('ghp_test_token', { fetch: mockFetch })

    // Full sync reads both pages and returns page-1 ETag
    const full = await client.listAllNotifications({ force: true })
    expect(full.items.map(i => i.id)).toEqual(['p1-1', 'p2-1'])
    expect(full.etag).toBe('"etag-page-1"')
    expect(full.partial).toBe(false)
    expect(requests).toHaveLength(2)

    // Conditional poll sends If-None-Match and stops with 304 (1 request, 0 extra pages)
    mode = 'notModified'
    requests.length = 0
    const notMod = await client.listAllNotifications({ force: true, etag: full.etag })
    expect(notMod.notModified).toBe(true)
    expect(notMod.etag).toBe('"etag-page-1"')
    expect(requests).toHaveLength(1)
    expect(requests[0]?.ifNoneMatch).toBe('"etag-page-1"')

    // Incremental stop avoids fetching page 2 when shouldStopAfterPage returns true
    mode = 'incremental'
    requests.length = 0
    const partial = await client.listAllNotifications({
      force: true,
      etag: full.etag,
      shouldStopAfterPage: () => true,
    })
    expect(partial.partial).toBe(true)
    expect(partial.items.map(i => i.id)).toEqual(['p1-1'])
    expect(requests).toHaveLength(1)
    expect(client.getRateLimitSnapshot().core?.remaining).toBe(4999)
  })

  it('uses partial GraphQL data without N-request fallback and negatively caches inaccessible threads', async () => {
    const graphqlCalls: string[] = []
    const mockFetch: FetchLike = vi.fn(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { query: string }
      graphqlCalls.push(body.query)
      return new Response(JSON.stringify({
        data: {
          rateLimit: {
            limit: 5000,
            remaining: 4980,
            resetAt: '2026-12-22T12:00:00Z',
            cost: 1,
          },
          r0: {
            t0: {
              state: 'MERGED',
              isDraft: false,
              url: 'https://github.com/antfu/unocss/pull/10',
              author: { __typename: 'User', login: 'antfu' },
              participants: { nodes: [] },
              reactionGroups: [],
            },
            t1: null,
          },
        },
        errors: [
          {
            type: 'NOT_FOUND',
            path: ['r0', 't1'],
            message: 'Could not resolve to a PullRequest with the number of 999.',
          },
        ],
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })

    const client = new ForgesGitHubClient('ghp_test_token', { fetch: mockFetch })
    const okItem = makeNotification({ id: 'ok', subjectNumber: 10, subjectUrl: 'https://github.com/antfu/unocss/pull/10' })
    const missingItem = makeNotification({ id: 'missing', subjectNumber: 999, subjectUrl: 'https://github.com/antfu/unocss/pull/999' })

    const firstResult = await client.enrichThreads([okItem, missingItem])
    expect(graphqlCalls).toHaveLength(1)
    expect(firstResult.get(getEnrichmentCacheKey(okItem)!)?.state).toBe('merged')
    expect(firstResult.has(getEnrichmentCacheKey(missingItem)!)).toBe(false)
    expect(client.getRateLimitSnapshot().graphql?.remaining).toBe(4980)

    // Subsequent call for the known NOT_FOUND thread is skipped via negative cache (0 GraphQL calls)
    const secondResult = await client.enrichThreads([missingItem])
    expect(graphqlCalls).toHaveLength(1)
    expect(secondResult.size).toBe(0)
  })

  it('aborts GraphQL enrichment immediately on RATE_LIMITED without individual fallback requests', async () => {
    const mockFetch: FetchLike = vi.fn(async () => {
      return new Response(JSON.stringify({
        data: {
          rateLimit: {
            limit: 5000,
            remaining: 0,
            resetAt: '2099-01-01T00:00:00Z',
            cost: 0,
          },
        },
        errors: [
          { type: 'RATE_LIMITED', message: 'API rate limit already exceeded' },
        ],
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })

    const client = new ForgesGitHubClient('ghp_test_token', { fetch: mockFetch })
    const items = Array.from({ length: 10 }, (_, idx) =>
      makeNotification({ id: `r-${idx}`, subjectNumber: idx + 1 }))

    await expect(client.enrichThreads(items)).rejects.toThrow(RateLimitedError)
    // Strictly 1 request, NOT 1 + 10 individual fallback requests
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(client.getRateLimitSnapshot().rateLimitedUntil).toBeGreaterThan(Date.now())

    // Subsequent call while rateLimitedUntil is active sends 0 requests
    const skipped = await client.enrichThreads(items)
    expect(skipped.size).toBe(0)
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('extracts reset timestamp from GitHub /rate_limit response for REST and GraphQL', () => {
    const payload = {
      resources: {
        core: { limit: 5000, remaining: 0, reset: 1_800_000_000 },
        graphql: { limit: 5000, remaining: 0, reset: 1_800_003_600 },
      },
    }

    expect(extractResetAtFromRateLimitResponse(payload, false)).toBe(1_800_000_000_000)
    expect(extractResetAtFromRateLimitResponse(payload, true)).toBe(1_800_003_600_000)

    expect(extractResetAtFromRateLimitResponse({
      resources: {
        core: { limit: 5000, remaining: 4000, reset: 1_800_000_000 },
        graphql: { limit: 5000, remaining: 0, reset: 1_800_003_600 },
      },
    }, false)).toBe(1_800_003_600_000)

    expect(extractResetAtFromRateLimitResponse({
      resources: {
        core: { limit: 5000, remaining: 4000, reset: 1_800_000_000 },
        graphql: { limit: 5000, remaining: 4500, reset: 1_800_003_600 },
      },
    }, false)).toBeUndefined()
  })

  it('parses workflow run approval statuses and enriches approval_requested notifications via REST with graceful 403/404 handling', async () => {
    expect(parseWorkflowRunApprovalStatus({ status: 'waiting' })).toBe('waiting')
    expect(parseWorkflowRunApprovalStatus({ status: 'action_required' })).toBe('waiting')
    expect(parseWorkflowRunApprovalStatus({ status: 'in_progress' })).toBe('resolved')
    expect(parseWorkflowRunApprovalStatus({ status: 'queued' })).toBe('resolved')
    expect(parseWorkflowRunApprovalStatus({ status: 'completed', conclusion: 'success' })).toBe('resolved')
    expect(parseWorkflowRunApprovalStatus({ status: null })).toBeNull()
    expect(parseWorkflowRunApprovalStatus(undefined)).toBeNull()

    const requestedUrls: string[] = []
    const mockFetch: FetchLike = vi.fn(async (input) => {
      const url = typeof input === 'string'
        ? input
        : input.toString()
      requestedUrls.push(url)

      if (url.endsWith('/actions/runs/101')) {
        return new Response(JSON.stringify({
          id: 101,
          status: 'waiting',
          conclusion: null,
          html_url: 'https://github.com/vite-pwa/astro/actions/runs/101',
        }), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-remaining': '4990',
            'x-ratelimit-resource': 'core',
          },
        })
      }

      if (url.endsWith('/actions/runs/102')) {
        return new Response(JSON.stringify({
          id: 102,
          status: 'in_progress',
          conclusion: null,
          html_url: 'https://github.com/vite-pwa/astro/actions/runs/102',
        }), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'x-ratelimit-limit': '5000',
            'x-ratelimit-remaining': '4989',
            'x-ratelimit-resource': 'core',
          },
        })
      }

      if (url.endsWith('/actions/runs/403')) {
        return new Response(JSON.stringify({ message: 'Resource not accessible by integration' }), {
          status: 403,
          headers: { 'content-type': 'application/json' },
        })
      }

      return new Response(JSON.stringify({ message: 'Not Found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      })
    })

    const client = new ForgesGitHubClient('ghp_test_token', { fetch: mockFetch })

    const makeApproval = (id: string, runId?: string): NotificationItem => makeNotification({
      id,
      repoOwner: 'vite-pwa',
      repoName: 'astro',
      repoFullName: 'vite-pwa/astro',
      title: 'github-actions[bot] requested your review to deploy to an environment',
      reason: 'approval_requested',
      subjectKind: 'other',
      subjectNumber: undefined,
      subjectUrl: runId
        ? `https://github.com/vite-pwa/astro/actions/runs/${runId}`
        : 'https://github.com/vite-pwa/astro/actions',
      apiSubjectUrl: runId
        ? `https://api.github.com/repos/vite-pwa/astro/actions/runs/${runId}`
        : undefined,
    })

    const waiting = makeApproval('a-wait', '101')
    const waitingDup = makeApproval('a-wait-dup', '101')
    const resolved = makeApproval('a-done', '102')
    const forbidden = makeApproval('a-403', '403')
    const missing = makeApproval('a-404', '404')
    const noRunId = makeApproval('a-none')

    expect(getEnrichmentCacheKey(waiting)).toBe('vite-pwa/astro#workflow_run#101')
    expect(getEnrichmentCacheKey(noRunId)).toBeNull()

    // Approval runs must never be put into GraphQL queries
    const { aliasMap } = buildEnrichmentGraphQLQuery([waiting, resolved])
    expect(aliasMap.size).toBe(0)

    const result = await client.enrichThreads([
      waiting,
      waitingDup,
      resolved,
      forbidden,
      missing,
      noRunId,
    ])

    // 4 unique REST calls (101 deduplicated, noRunId skipped, 0 GraphQL calls)
    expect(requestedUrls).toEqual([
      'https://api.github.com/repos/vite-pwa/astro/actions/runs/101',
      'https://api.github.com/repos/vite-pwa/astro/actions/runs/102',
      'https://api.github.com/repos/vite-pwa/astro/actions/runs/403',
      'https://api.github.com/repos/vite-pwa/astro/actions/runs/404',
    ])
    expect(result.get(getEnrichmentCacheKey(waiting)!)?.approvalStatus).toBe('waiting')
    expect(result.get(getEnrichmentCacheKey(waiting)!)?.state).toBe('unknown')
    expect(result.get(getEnrichmentCacheKey(resolved)!)?.approvalStatus).toBe('resolved')
    expect(result.get(getEnrichmentCacheKey(resolved)!)?.canonicalUrl).toBe('https://github.com/vite-pwa/astro/actions/runs/102')
    expect(result.has(getEnrichmentCacheKey(forbidden)!)).toBe(false)
    expect(result.has(getEnrichmentCacheKey(missing)!)).toBe(false)

    // Subsequent call for 403/404 runs is skipped via negative cache (0 extra requests)
    const retryCountBefore = requestedUrls.length
    const retryResult = await client.enrichThreads([forbidden, missing])
    expect(retryResult.size).toBe(0)
    expect(requestedUrls.length).toBe(retryCountBefore)
  })

  it('batches branch HEAD GraphQL queries per repo, parses responses, and negatively caches inaccessible refs', async () => {
    const targets = [
      {
        repoOwner: 'antfu',
        repoName: 'unocss',
        repoFullName: 'antfu/unocss',
        branch: 'main',
      },
      {
        repoOwner: 'antfu',
        repoName: 'unocss',
        repoFullName: 'antfu/unocss',
        branch: 'main',
      },
      {
        repoOwner: 'antfu',
        repoName: 'unocss',
        repoFullName: 'antfu/unocss',
        branch: 'feat/foo',
      },
      {
        repoOwner: 'vitejs',
        repoName: 'vite',
        repoFullName: 'vitejs/vite',
        branch: 'main',
      },
    ]
    const { query, aliasMap } = buildBranchHeadsGraphQLQuery(targets)
    expect(query.match(/repository\(/g)).toHaveLength(2)
    expect(query).toContain('refs/heads/main')
    expect(query).toContain('refs/heads/feat/foo')
    expect(aliasMap.size).toBe(3)

    const parsed = parseBranchHeadsGraphQLResponse({
      r0: {
        b0: {
          target: {
            oid: '1111111',
            committedDate: '2026-12-22T10:00:00Z',
            pushedDate: '2026-12-22T10:05:00Z',
          },
        },
        b1: null,
      },
      r1: {
        b2: {
          target: {
            oid: '2222222',
            committedDate: '2026-12-22T11:00:00Z',
            pushedDate: null,
          },
        },
      },
    }, aliasMap, 555)

    expect(parsed.size).toBe(2)
    expect(parsed.get(getBranchHeadCacheKey('antfu/unocss', 'main'))).toEqual({
      oid: '1111111',
      committedDate: '2026-12-22T10:00:00Z',
      pushedDate: '2026-12-22T10:05:00Z',
      fetchedAt: 555,
    })
    expect(parsed.get(getBranchHeadCacheKey('vitejs/vite', 'main'))).toEqual({
      oid: '2222222',
      committedDate: '2026-12-22T11:00:00Z',
      pushedDate: undefined,
      fetchedAt: 555,
    })

    const mockFetch: FetchLike = vi.fn(async () => new Response(JSON.stringify({
      data: {
        rateLimit: {
          limit: 5000,
          remaining: 4975,
          resetAt: '2026-12-22T12:00:00Z',
          cost: 1,
        },
        r0: {
          b0: {
            target: {
              oid: 'aaaaaaa',
              committedDate: '2026-12-22T10:00:00Z',
            },
          },
        },
        r1: null,
      },
      errors: [
        {
          type: 'NOT_FOUND',
          path: ['r1'],
          message: 'Repository not found',
        },
      ],
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }))

    const client = new ForgesGitHubClient('ghp_test_token', { fetch: mockFetch })
    const result = await client.fetchBranchHeads([targets[0], targets[3]])
    expect(mockFetch).toHaveBeenCalledTimes(1)
    expect(result.get(getBranchHeadCacheKey('antfu/unocss', 'main'))?.oid).toBe('aaaaaaa')
    expect(result.has(getBranchHeadCacheKey('vitejs/vite', 'main'))).toBe(false)
    expect(client.getRateLimitSnapshot().graphql?.remaining).toBe(4975)

    // Inaccessible repo is negatively cached (0 extra GraphQL calls)
    const cachedSkip = await client.fetchBranchHeads([targets[3]])
    expect(cachedSkip.size).toBe(0)
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('lists Discussion notifications via direct REST without triggering hidden GraphQL queries and honors X-Poll-Interval', async () => {
    const requestedUrls: string[] = []
    const mockFetch: FetchLike = vi.fn(async (input) => {
      const url = typeof input === 'string'
        ? input
        : input.toString()
      requestedUrls.push(url)
      return new Response(JSON.stringify([
        {
          id: 'disc-1',
          unread: true,
          reason: 'comment',
          updated_at: '2026-12-22T09:00:00Z',
          last_read_at: null,
          url: 'https://api.github.com/notifications/threads/disc-1',
          subject: {
            title: 'RFC: Lazy notifications',
            url: null,
            latest_comment_url: null,
            type: 'Discussion',
          },
          repository: {
            name: 'unocss',
            full_name: 'antfu/unocss',
            owner: {
              login: 'antfu',
              avatar_url: 'https://avatars.githubusercontent.com/u/11247099',
            },
          },
        },
      ]), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'etag': '"etag-disc"',
          'x-poll-interval': '60',
          'x-ratelimit-limit': '5000',
          'x-ratelimit-remaining': '4999',
          'x-ratelimit-resource': 'core',
        },
      })
    })

    const client = new ForgesGitHubClient('ghp_test_token', { fetch: mockFetch })
    const result = await client.listAllNotifications({ force: false })

    // Strictly 1 REST GET /notifications request and zero POST /graphql requests for discussions
    expect(requestedUrls).toHaveLength(1)
    expect(requestedUrls[0]).toContain('/notifications')
    expect(requestedUrls[0]).not.toContain('/graphql')
    expect(result.items).toHaveLength(1)
    expect(result.items[0]?.subjectKind).toBe('discussion')
    expect(result.items[0]?.subjectUrl).toBe('https://github.com/antfu/unocss/discussions')

    // Subsequent non-forced poll inside X-Poll-Interval is throttled with 0 network requests
    const throttled = await client.listAllNotifications({ force: false, etag: result.etag })
    expect(throttled.throttled).toBe(true)
    expect(requestedUrls).toHaveLength(1)
  })

  it('caps bisectEnrichmentBatch recursion depth so failing batches never fan out to singletons', async () => {
    const mockFetch: FetchLike = vi.fn(async () => new Response('Internal Server Error', { status: 502 }))
    const client = new ForgesGitHubClient('ghp_test_token', { fetch: mockFetch })
    const items = Array.from({ length: 16 }, (_, idx) =>
      makeNotification({ id: `err-${idx}`, subjectNumber: idx + 1 }))

    const result = await client.enrichThreads(items)
    expect(result.size).toBe(0)
    // Depth 0 (1 call) + Depth 1 (2 calls) + Depth 2 (4 calls) = 7 total, NOT 31!
    expect(mockFetch).toHaveBeenCalledTimes(7)
  })

  it('unsubscribes from a repository via DELETE /repos/{owner}/{repo}/subscription and treats 404 as idempotent', async () => {
    const calls: Array<{ method: string, url: string }> = []
    let responseStatus = 204
    const mockFetch: FetchLike = vi.fn(async (input, init) => {
      const url = typeof input === 'string'
        ? input
        : input.toString()
      calls.push({ method: init?.method ?? 'GET', url })
      if (responseStatus === 204)
        return new Response(null, { status: 204 })
      return new Response(JSON.stringify({ message: 'Not Found' }), {
        status: responseStatus,
        headers: { 'content-type': 'application/json' },
      })
    })

    const client = new ForgesGitHubClient('ghp_test_token', { fetch: mockFetch })

    await expect(client.unsubscribeRepo('antfu/unocss')).resolves.toBeUndefined()
    expect(calls[0]).toEqual({
      method: 'DELETE',
      url: 'https://api.github.com/repos/antfu/unocss/subscription',
    })

    // 404 means the user is already not watching the repository, so treat it as idempotent success.
    responseStatus = 404
    await expect(client.unsubscribeRepo('antfu/unocss')).resolves.toBeUndefined()
    expect(calls).toHaveLength(2)

    // Invalid repository names reject without making any HTTP request
    await expect(client.unsubscribeRepo('invalid-repo')).rejects.toThrow('Invalid repository name')
    expect(calls).toHaveLength(2)
  })

  it('records rate limit backoff and rethrows when unsubscribeRepo is rate limited', async () => {
    const resetEpochSec = Math.floor(Date.now() / 1000) + 120
    const mockFetch: FetchLike = vi.fn(async () => new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
      status: 429,
      headers: {
        'content-type': 'application/json',
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': String(resetEpochSec),
      },
    }))

    const client = new ForgesGitHubClient('ghp_test_token', { fetch: mockFetch })
    await expect(client.unsubscribeRepo('antfu/unocss')).rejects.toBeInstanceOf(RateLimitedError)
    expect(client.getRateLimitSnapshot().rateLimitedUntil).toBeGreaterThanOrEqual(resetEpochSec * 1000)
  })

  it('conditionally builds GraphQL optional fields per subject kind and parses all rowDisplay enrichment fields', () => {
    const prItem = makeNotification({
      id: 'pr-1',
      subjectKind: 'pull_request',
      subjectNumber: 42,
      subjectUrl: 'https://github.com/antfu/unocss/pull/42',
    })
    const issueItem = makeNotification({
      id: 'issue-1',
      subjectKind: 'issue',
      subjectNumber: 43,
      subjectUrl: 'https://github.com/antfu/unocss/issues/43',
    })
    const discussionItem = makeNotification({
      id: 'disc-1',
      subjectKind: 'discussion',
      subjectNumber: 44,
      subjectUrl: 'https://github.com/antfu/unocss/discussions/44',
    })
    const items = [prItem, issueItem, discussionItem]

    // Default query omits all optional fields
    const defaultQuery = buildEnrichmentGraphQLQuery(items).query
    expect(defaultQuery).not.toContain('avatarUrl')
    expect(defaultQuery).not.toContain('authorAssociation')
    expect(defaultQuery).not.toContain('labels(first: 5)')
    expect(defaultQuery).not.toContain('reactionGroups')
    expect(defaultQuery).not.toContain('statusCheckRollup')
    expect(defaultQuery).not.toContain('reviewDecision')
    expect(defaultQuery).not.toContain('additions')
    expect(defaultQuery).not.toContain('deletions')
    expect(defaultQuery).not.toContain('comments { totalCount }')

    // PR-only fields must never appear on issue or discussion selections
    const prOnlyQuery = buildEnrichmentGraphQLQuery(items, {
      includeCiStatus: true,
      includeReviewDecision: true,
      includeDiffStats: true,
    }).query
    const prLine = prOnlyQuery.split('\n').find(line => line.includes('pullRequest(number: 42)'))!
    const issueLine = prOnlyQuery.split('\n').find(line => line.includes('issue(number: 43)'))!
    const discLine = prOnlyQuery.split('\n').find(line => line.includes('discussion(number: 44)'))!

    expect(prLine).toContain('reviewDecision')
    expect(prLine).toContain('additions deletions')
    expect(prLine).toContain('commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }')
    for (const nonPrLine of [issueLine, discLine]) {
      expect(nonPrLine).not.toContain('reviewDecision')
      expect(nonPrLine).not.toContain('additions')
      expect(nonPrLine).not.toContain('statusCheckRollup')
    }

    // All optional fields enabled
    const allOptions = {
      includeAuthorAvatar: true,
      includeAuthorAssociation: true,
      includeLabels: true,
      includeReactions: true,
      includeCiStatus: true,
      includeReviewDecision: true,
      includeDiffStats: true,
      includeComments: true,
    }
    const { query: fullQuery, aliasMap } = buildEnrichmentGraphQLQuery(items, allOptions)
    expect(fullQuery).toContain('avatarUrl(size: 40)')
    expect(fullQuery).toContain('authorAssociation')
    expect(fullQuery).toContain('labels(first: 5) { nodes { name color } }')
    expect(fullQuery).toContain('reactionGroups { content reactors { totalCount } }')
    expect(fullQuery).toContain('comments { totalCount }')
    expect(fullQuery).toContain('reviewDecision')
    expect(fullQuery).toContain('additions deletions')
    expect(fullQuery).toContain('statusCheckRollup { state }')

    const parsed = parseEnrichmentGraphQLResponse({
      r0: {
        t0: {
          state: 'OPEN',
          isDraft: false,
          author: { __typename: 'User', login: 'antfu', avatarUrl: 'https://avatars.githubusercontent.com/u/11247099?s=40' },
          authorAssociation: 'OWNER',
          labels: {
            nodes: [
              { name: 'feat', color: '0075ca' },
              { name: 'priority', color: 'd73a4a' },
            ],
          },
          reactionGroups: [
            {
              content: 'ROCKET',
              reactors: { totalCount: 4 },
            },
          ],
          comments: { totalCount: 7 },
          reviewDecision: 'APPROVED',
          additions: 120,
          deletions: 15,
          commits: {
            nodes: [
              {
                commit: {
                  statusCheckRollup: { state: 'SUCCESS' },
                },
              },
            ],
          },
        },
        t1: {
          state: 'OPEN',
          author: { __typename: 'User', login: 'contributor-1', avatarUrl: 'https://avatars.githubusercontent.com/u/1?s=40' },
          authorAssociation: 'FIRST_TIME_CONTRIBUTOR',
          labels: { nodes: [] },
          reactionGroups: [],
          comments: { totalCount: 0 },
        },
        t2: {
          closed: false,
          author: { __typename: 'User', login: 'member-1', avatarUrl: 'https://avatars.githubusercontent.com/u/2?s=40' },
          authorAssociation: 'MEMBER',
          labels: {
            nodes: [
              { name: 'q&a', color: 'a2eeef' },
            ],
          },
          comments: { totalCount: 3 },
        },
      },
    }, aliasMap, 1234, allOptions)

    const pr = parsed.get(getEnrichmentCacheKey(prItem)!)!
    expect(pr.author).toEqual({
      login: 'antfu',
      avatarUrl: 'https://avatars.githubusercontent.com/u/11247099?s=40',
      isBot: false,
    })
    expect(pr.authorAssociation).toBe('OWNER')
    expect(pr.labels).toEqual([
      { name: 'feat', color: '0075ca' },
      { name: 'priority', color: 'd73a4a' },
    ])
    expect(pr.reactions?.rocket).toBe(4)
    expect(pr.commentCount).toBe(7)
    expect(pr.reviewDecision).toBe('APPROVED')
    expect(pr.additions).toBe(120)
    expect(pr.deletions).toBe(15)
    expect(pr.ciStatus).toBe('SUCCESS')
    expect(pr.fetchedOptionalFields).toEqual([
      'authorAvatar',
      'authorAssociation',
      'labels',
      'reactions',
      'comments',
      'ciStatus',
      'reviewDecision',
      'diffStats',
    ])

    const issue = parsed.get(getEnrichmentCacheKey(issueItem)!)!
    expect(issue.authorAssociation).toBe('FIRST_TIME_CONTRIBUTOR')
    expect(issue.labels).toEqual([])
    expect(issue.commentCount).toBe(0)
    expect(issue.ciStatus).toBeUndefined()
    expect(issue.fetchedOptionalFields).toEqual([
      'authorAvatar',
      'authorAssociation',
      'labels',
      'reactions',
      'comments',
    ])

    const disc = parsed.get(getEnrichmentCacheKey(discussionItem)!)!
    expect(disc.authorAssociation).toBe('MEMBER')
    expect(disc.labels).toEqual([
      { name: 'q&a', color: 'a2eeef' },
    ])
    expect(disc.commentCount).toBe(3)
    expect(disc.fetchedOptionalFields).toEqual([
      'authorAvatar',
      'authorAssociation',
      'labels',
      'reactions',
      'comments',
    ])
  })
})
