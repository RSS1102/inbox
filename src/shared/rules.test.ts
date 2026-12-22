import type { AppSettings, CustomRule, NotificationItem } from './types'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, MS_PER_DAY } from './constants'
import { evaluateNotificationRules } from './rules'

const NOW = Date.parse('2026-12-22T12:00:00.000Z')

function createItem(overrides: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id: '1001',
    repoOwner: 'antfu',
    repoName: 'eslint-config',
    repoFullName: 'antfu/eslint-config',
    title: 'Fix lint rule',
    reason: 'subscribed',
    unread: true,
    subjectKind: 'pull_request',
    subjectNumber: 42,
    subjectUrl: 'https://github.com/antfu/eslint-config/pull/42',
    updatedAt: new Date(NOW - 1000 * 60 * 30).toISOString(),
    pinned: false,
    ...overrides,
  }
}

function createSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...overrides,
    presets: {
      ...DEFAULT_SETTINGS.presets,
      ...overrides.presets,
    },
  }
}

describe('evaluateNotificationRules', () => {
  it('bypasses all rules when pinned', () => {
    const item = createItem({
      pinned: true,
      unread: false,
      enrichment: {
        state: 'merged',
        participants: [],
        fetchedAt: NOW,
        updatedAt: new Date(NOW).toISOString(),
      },
    })
    expect(evaluateNotificationRules(item, createSettings(), [], NOW)).toBeNull()
  })

  it('bypasses all rules when autoDismissEnabled is false', () => {
    const item = createItem({
      unread: false,
      enrichment: {
        state: 'closed',
        participants: [],
        fetchedAt: NOW,
        updatedAt: new Date(NOW).toISOString(),
      },
    })
    expect(evaluateNotificationRules(item, createSettings({ autoDismissEnabled: false }), [], NOW)).toBeNull()
  })

  it('auto-dismisses closed/merged notifications when already read or subscribed', () => {
    const mergedSubscribed = createItem({
      reason: 'subscribed',
      unread: true,
      enrichment: {
        state: 'merged',
        participants: [],
        fetchedAt: NOW,
        updatedAt: new Date(NOW).toISOString(),
      },
    })
    expect(evaluateNotificationRules(mergedSubscribed, createSettings(), [], NOW)?.ruleId).toBe('preset:closed-or-merged')

    const closedReadMention = createItem({
      reason: 'mention',
      unread: false,
      enrichment: {
        state: 'closed',
        participants: [],
        fetchedAt: NOW,
        updatedAt: new Date(NOW).toISOString(),
      },
    })
    expect(evaluateNotificationRules(closedReadMention, createSettings(), [], NOW)?.ruleId).toBe('preset:closed-or-merged')

    const closedUnreadMention = createItem({
      reason: 'mention',
      unread: true,
      enrichment: {
        state: 'closed',
        participants: [],
        fetchedAt: NOW,
        updatedAt: new Date(NOW).toISOString(),
      },
    })
    expect(evaluateNotificationRules(closedUnreadMention, createSettings(), [], NOW)).toBeNull()
  })

  it('auto-dismisses Renovate and Dependabot PRs when not participating', () => {
    const renovateTitle = createItem({
      title: 'chore(deps): update dependency vite to v8.3.8',
      reason: 'subscribed',
    })
    expect(evaluateNotificationRules(renovateTitle, createSettings(), [], NOW)?.ruleId).toBe('preset:dependency-bots')

    const dependabotAuthor = createItem({
      title: 'Bump tar from 6 to 7',
      reason: 'subscribed',
      enrichment: {
        state: 'open',
        author: { login: 'dependabot[bot]', isBot: true },
        participants: [],
        fetchedAt: NOW,
        updatedAt: new Date(NOW).toISOString(),
      },
    })
    expect(evaluateNotificationRules(dependabotAuthor, createSettings(), [], NOW)?.ruleId).toBe('preset:dependency-bots')

    const participatingOnRenovate = createItem({
      title: 'chore(deps): update dependency vite to v8.3.8',
      reason: 'mention',
    })
    expect(evaluateNotificationRules(participatingOnRenovate, createSettings(), [], NOW)).toBeNull()
  })

  it('auto-dismisses PR commit push notifications', () => {
    const filesUrl = createItem({
      subjectUrl: 'https://github.com/antfu/eslint-config/pull/42/files/abc123',
    })
    expect(evaluateNotificationRules(filesUrl, createSettings(), [], NOW)?.ruleId).toBe('preset:pr-commit-pushed')

    const silentPush = createItem({
      reason: 'subscribed',
      lastReadAt: new Date(NOW - 1000 * 60 * 60).toISOString(),
      latestCommentUrl: undefined,
    })
    expect(evaluateNotificationRules(silentPush, createSettings(), [], NOW)?.ruleId).toBe('preset:pr-commit-pushed')
  })

  it('auto-dismisses cancelled CI workflow notifications', () => {
    const cancelled = createItem({
      subjectKind: 'check_suite',
      reason: 'ci_activity',
      title: 'CI workflow run cancelled for main branch',
    })
    expect(evaluateNotificationRules(cancelled, createSettings(), [], NOW)?.ruleId).toBe('preset:cancelled-ci')
  })

  it('auto-dismisses stale review requests and CI activity older than configured days', () => {
    const staleReview = createItem({
      reason: 'review_requested',
      updatedAt: new Date(NOW - 3 * MS_PER_DAY).toISOString(),
    })
    expect(evaluateNotificationRules(staleReview, createSettings(), [], NOW)?.ruleId).toBe('preset:stale-review-or-ci')

    const freshReview = createItem({
      reason: 'review_requested',
      updatedAt: new Date(NOW - 1 * MS_PER_DAY).toISOString(),
    })
    expect(evaluateNotificationRules(freshReview, createSettings(), [], NOW)).toBeNull()
  })

  it('evaluates custom rules with repo glob, bot flag, regex, and action', () => {
    const rules: CustomRule[] = [
      {
        id: 'mute-release-prs',
        name: 'Mute release-please',
        enabled: true,
        repoPattern: 'antfu/*',
        isBotAuthor: true,
        titleRegex: '^chore\\(main\\): release',
        action: 'unsubscribe',
      },
    ]

    const item = createItem({
      title: 'chore(main): release 1.2.0',
      reason: 'subscribed',
      enrichment: {
        state: 'open',
        author: { login: 'release-please[bot]', isBot: true },
        participants: [],
        fetchedAt: NOW,
        updatedAt: new Date(NOW).toISOString(),
      },
    })

    const match = evaluateNotificationRules(item, createSettings(), rules, NOW)
    expect(match).toEqual({
      ruleId: 'custom:mute-release-prs',
      ruleName: 'Mute release-please',
      action: 'unsubscribe',
    })
  })
})
