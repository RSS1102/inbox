import type { NotificationItem } from '../shared/types'
import { describe, expect, it } from 'vitest'
import {
  buildEnrichmentGraphQLQuery,
  extractResetAtFromRateLimitResponse,
  getEnrichmentCacheKey,
  parseEnrichmentGraphQLResponse,
} from './github-client'

describe('github-client GraphQL enrichment', () => {
  it('builds batched GraphQL query and parses PR, Issue, and Discussion responses', () => {
    const items: NotificationItem[] = [
      {
        id: '1',
        repoOwner: 'antfu',
        repoName: 'unocss',
        repoFullName: 'antfu/unocss',
        title: 'chore(deps): update vite',
        reason: 'subscribed',
        unread: true,
        subjectKind: 'pull_request',
        subjectNumber: 101,
        subjectUrl: 'https://github.com/antfu/unocss/pull/101',
        updatedAt: '2026-12-22T09:00:00.000Z',
        pinned: false,
      },
      {
        id: '2',
        repoOwner: 'antfu',
        repoName: 'unocss',
        repoFullName: 'antfu/unocss',
        title: 'Question about presetWind4',
        reason: 'comment',
        unread: true,
        subjectKind: 'discussion',
        subjectNumber: 55,
        subjectUrl: 'https://github.com/antfu/unocss/discussions/55',
        updatedAt: '2026-12-22T08:00:00.000Z',
        pinned: false,
      },
    ]

    const { query, aliasMap } = buildEnrichmentGraphQLQuery(items)
    expect(query).toContain('issueOrPullRequest(number: 101)')
    expect(query).toContain('discussion(number: 55)')

    const parsed = parseEnrichmentGraphQLResponse({
      n0: {
        issueOrPullRequest: {
          __typename: 'PullRequest',
          state: 'MERGED',
          isDraft: false,
          url: 'https://github.com/antfu/unocss/pull/101',
          author: { __typename: 'Bot', login: 'renovate[bot]', avatarUrl: 'https://avatars.githubusercontent.com/in/2740' },
          comments: { totalCount: 2 },
          participants: {
            nodes: [
              { login: 'antfu', avatarUrl: 'https://avatars.githubusercontent.com/u/11247099' },
            ],
          },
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
      },
      n1: {
        discussion: {
          closed: false,
          url: 'https://github.com/antfu/unocss/discussions/55',
          author: { __typename: 'User', login: 'octocat' },
          comments: { totalCount: 4 },
          reactionGroups: [],
        },
      },
    }, aliasMap, 999)

    const prKey = getEnrichmentCacheKey(items[0])!
    const pr = parsed.get(prKey)!
    expect(pr.state).toBe('merged')
    expect(pr.author?.isBot).toBe(true)
    expect(pr.participants.map(p => p.login)).toEqual(['renovate[bot]', 'antfu'])
    expect(pr.reactions?.thumbsUp).toBe(5)
    expect(pr.reactions?.heart).toBe(3)

    const discKey = getEnrichmentCacheKey(items[1])!
    const disc = parsed.get(discKey)!
    expect(disc.state).toBe('open')
    expect(disc.author?.login).toBe('octocat')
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
})
