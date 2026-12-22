import type { AppSettings, CustomRule, NotificationItem } from './types'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, MS_PER_DAY } from './constants'
import {
  compareSemver,
  evaluateNotificationRules,
  evaluateSupersededReleases,
  parseReleaseTag,
} from './rules'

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

type SettingsOverrides = Omit<Partial<AppSettings>, 'presets'> & {
  presets?: Partial<AppSettings['presets']>
}

function createSettings(overrides: SettingsOverrides = {}): AppSettings {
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

  it('auto-dismisses closed/merged PRs and issues across reasons except unread direct mentions', () => {
    const createEnriched = (
      state: 'closed' | 'merged' | 'open' | 'draft',
      overrides: Partial<NotificationItem> = {},
    ): NotificationItem => createItem({
      ...overrides,
      enrichment: {
        state,
        participants: [],
        fetchedAt: NOW,
        updatedAt: new Date(NOW).toISOString(),
      },
    })

    const expectedMatch = {
      ruleId: 'preset:closed-or-merged',
      ruleName: 'Closed / merged',
      action: 'markDone',
    }

    const autoDismissReasons = [
      'subscribed',
      'comment',
      'author',
      'team_mention',
      'review_requested',
    ] as const

    // Merged & closed PRs and closed issues across subscribed, comment, author, team_mention, review_requested (read & unread)
    for (const reason of autoDismissReasons) {
      for (const unread of [true, false]) {
        expect(
          evaluateNotificationRules(createEnriched('merged', { subjectKind: 'pull_request', reason, unread }), createSettings(), [], NOW),
        ).toEqual(expectedMatch)
        expect(
          evaluateNotificationRules(createEnriched('closed', { subjectKind: 'pull_request', reason, unread }), createSettings(), [], NOW),
        ).toEqual(expectedMatch)
        expect(
          evaluateNotificationRules(createEnriched('closed', { subjectKind: 'issue', reason, unread }), createSettings(), [], NOW),
        ).toEqual(expectedMatch)
      }
    }

    // Already-read direct mention on closed/merged is auto-dismissed
    expect(
      evaluateNotificationRules(createEnriched('closed', { reason: 'mention', unread: false }), createSettings(), [], NOW),
    ).toEqual(expectedMatch)
    expect(
      evaluateNotificationRules(createEnriched('merged', { reason: 'mention', unread: false }), createSettings(), [], NOW),
    ).toEqual(expectedMatch)

    // Unread direct mention on closed/merged is preserved
    expect(
      evaluateNotificationRules(createEnriched('closed', { reason: 'mention', unread: true }), createSettings(), [], NOW),
    ).toBeNull()
    expect(
      evaluateNotificationRules(createEnriched('merged', { reason: 'mention', unread: true }), createSettings(), [], NOW),
    ).toBeNull()

    // Open / draft items are not dismissed by closedOrMerged
    expect(
      evaluateNotificationRules(createEnriched('open', { reason: 'author', unread: true }), createSettings(), [], NOW),
    ).toBeNull()
    expect(
      evaluateNotificationRules(createEnriched('draft', { reason: 'comment', unread: false }), createSettings(), [], NOW),
    ).toBeNull()

    // Respects pinned bypass, preset toggle, autoDismissEnabled, and dryRun
    const unreadMergedAuthor = createEnriched('merged', { reason: 'author', unread: true })
    expect(
      evaluateNotificationRules({ ...unreadMergedAuthor, pinned: true }, createSettings(), [], NOW),
    ).toBeNull()
    const presetDisabled = createSettings({
      presets: { closedOrMerged: false },
    })
    expect(
      evaluateNotificationRules(unreadMergedAuthor, presetDisabled, [], NOW),
    ).toBeNull()
    expect(
      evaluateNotificationRules(unreadMergedAuthor, createSettings({ autoDismissEnabled: false }), [], NOW),
    ).toBeNull()
    expect(
      evaluateNotificationRules(unreadMergedAuthor, createSettings({ dryRun: true }), [], NOW),
    ).toEqual(expectedMatch)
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

  it('auto-dismisses CI activity and CheckSuite notifications regardless of read state or outcome', () => {
    const failedRead = createItem({
      subjectKind: 'check_suite',
      reason: 'ci_activity',
      title: 'ecosystem-playground workflow run failed for main branch',
      unread: false,
      updatedAt: new Date(NOW - 1000 * 60 * 60 * 19).toISOString(),
    })
    expect(evaluateNotificationRules(failedRead, createSettings(), [], NOW)).toEqual({
      ruleId: 'preset:ci-activity',
      ruleName: 'CI activity',
      action: 'markDone',
    })

    const failedUnread = createItem({
      subjectKind: 'check_suite',
      reason: 'ci_activity',
      title: 'CI workflow run failed for main branch',
      unread: true,
    })
    expect(evaluateNotificationRules(failedUnread, createSettings(), [], NOW)?.ruleId).toBe('preset:ci-activity')

    const succeeded = createItem({
      subjectKind: 'check_suite',
      reason: 'ci_activity',
      title: 'CI workflow run succeeded for main branch',
      unread: true,
    })
    expect(evaluateNotificationRules(succeeded, createSettings(), [], NOW)?.ruleId).toBe('preset:ci-activity')

    const checkSuiteOnly = createItem({
      subjectKind: 'check_suite',
      reason: 'subscribed',
      title: 'Workflow run failed for main branch',
      unread: true,
    })
    expect(evaluateNotificationRules(checkSuiteOnly, createSettings(), [], NOW)?.ruleId).toBe('preset:ci-activity')

    const ciReasonOnly = createItem({
      subjectKind: 'other',
      reason: 'ci_activity',
      title: 'Build failed on main',
      unread: false,
    })
    expect(evaluateNotificationRules(ciReasonOnly, createSettings(), [], NOW)?.ruleId).toBe('preset:ci-activity')

    const cancelledWithCancelledPresetOff = createItem({
      subjectKind: 'check_suite',
      reason: 'ci_activity',
      title: 'CI workflow run cancelled for main branch',
    })
    expect(
      evaluateNotificationRules(
        cancelledWithCancelledPresetOff,
        createSettings({
          presets: { cancelledCi: false },
        }),
        [],
        NOW,
      )?.ruleId,
    ).toBe('preset:ci-activity')

    const pinnedCi = createItem({
      subjectKind: 'check_suite',
      reason: 'ci_activity',
      title: 'ecosystem-playground workflow run failed for main branch',
      pinned: true,
    })
    expect(evaluateNotificationRules(pinnedCi, createSettings(), [], NOW)).toBeNull()

    expect(
      evaluateNotificationRules(failedRead, createSettings({ autoDismissEnabled: false }), [], NOW),
    ).toBeNull()

    expect(
      evaluateNotificationRules(failedRead, createSettings({ dryRun: true }), [], NOW)?.ruleId,
    ).toBe('preset:ci-activity')
  })

  it('falls back to cancelledCi and staleReviewOrCi when ciActivity preset is disabled', () => {
    const ciDisabled = createSettings({
      presets: { ciActivity: false },
    })

    const cancelled = createItem({
      subjectKind: 'check_suite',
      reason: 'ci_activity',
      title: 'CI workflow run cancelled for main branch',
    })
    expect(evaluateNotificationRules(cancelled, ciDisabled, [], NOW)?.ruleId).toBe('preset:cancelled-ci')

    const freshFailed = createItem({
      subjectKind: 'check_suite',
      reason: 'ci_activity',
      title: 'ecosystem-playground workflow run failed for main branch',
      unread: false,
      updatedAt: new Date(NOW - 1000 * 60 * 60 * 19).toISOString(),
    })
    expect(evaluateNotificationRules(freshFailed, ciDisabled, [], NOW)).toBeNull()

    const staleFailed = createItem({
      subjectKind: 'check_suite',
      reason: 'ci_activity',
      title: 'ecosystem-playground workflow run failed for main branch',
      updatedAt: new Date(NOW - 3 * MS_PER_DAY).toISOString(),
    })
    expect(evaluateNotificationRules(staleFailed, ciDisabled, [], NOW)?.ruleId).toBe('preset:stale-review-or-ci')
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

function createReleaseItem(
  id: string,
  title: string,
  overrides: Partial<NotificationItem> = {},
): NotificationItem {
  return createItem({
    id,
    title,
    reason: 'subscribed',
    subjectKind: 'release',
    subjectNumber: undefined,
    subjectUrl: `https://github.com/antfu/eslint-config/releases`,
    ...overrides,
  })
}

describe('parseReleaseTag & compareSemver', () => {
  it('parses standard, prerelease, release-prefixed, and monorepo scoped tags', () => {
    expect(parseReleaseTag('v0.9.2')).toEqual({
      packageScope: '',
      major: 0,
      minor: 9,
      patch: 2,
      prerelease: [],
      displayVersion: 'v0.9.2',
    })
    expect(parseReleaseTag('0.9.2')?.packageScope).toBe('')
    expect(parseReleaseTag('v1.2.3-beta.1')).toMatchObject({
      packageScope: '',
      major: 1,
      minor: 2,
      patch: 3,
      prerelease: ['beta', 1],
    })
    expect(parseReleaseTag('@scope/a@1.2.0')).toMatchObject({
      packageScope: '@scope/a',
      major: 1,
      minor: 2,
      patch: 0,
    })
    expect(parseReleaseTag('pkg-a-v1.2.0')).toMatchObject({
      packageScope: 'pkg-a',
      major: 1,
      minor: 2,
      patch: 0,
    })
    expect(parseReleaseTag('pkg-a/v1.2.0')).toMatchObject({
      packageScope: 'pkg-a',
      major: 1,
      minor: 2,
      patch: 0,
    })
    expect(parseReleaseTag('Release v1.2.3', true)).toMatchObject({
      packageScope: '',
      major: 1,
      minor: 2,
      patch: 3,
    })
    expect(parseReleaseTag('v1.2.3 - Big update', true)).toMatchObject({
      packageScope: '',
      major: 1,
      minor: 2,
      patch: 3,
    })
    expect(parseReleaseTag('Nightly build 2026-12-22', true)).toBeNull()
    expect(parseReleaseTag('Migrating from v1.0.0 to v2.0.0', true)).toBeNull()
  })

  it('compares semver precedence accurately including numeric and prerelease identifiers', () => {
    const v = (tag: string) => parseReleaseTag(tag)!
    expect(compareSemver(v('v0.10.0'), v('v0.9.9'))).toBeGreaterThan(0)
    expect(compareSemver(v('v0.9.2'), v('v0.9.1'))).toBeGreaterThan(0)
    expect(compareSemver(v('v1.0.0'), v('v1.0.0-beta.2'))).toBeGreaterThan(0)
    expect(compareSemver(v('v1.0.0-beta.10'), v('v1.0.0-beta.2'))).toBeGreaterThan(0)
    expect(compareSemver(v('v1.0.0-alpha.1'), v('v1.0.0-alpha'))).toBeGreaterThan(0)
    expect(compareSemver(v('v1.0.0-alpha'), v('v1.0.0-1'))).toBeGreaterThan(0)
    expect(compareSemver(v('v1.0.0+build.1'), v('v1.0.0+build.2'))).toBe(0)
  })
})

describe('evaluateSupersededReleases', () => {
  it('dismisses older releases (v0.9.1, v0.9.0) while keeping latest (v0.9.2)', () => {
    const items = [
      createReleaseItem('r2', 'v0.9.2'),
      createReleaseItem('r1', 'v0.9.1'),
      createReleaseItem('r0', 'v0.9.0'),
    ]

    const matches = evaluateSupersededReleases(items, createSettings())
    expect(Array.from(matches.keys()).sort()).toEqual(['r0', 'r1'])
    expect(matches.get('r1')).toEqual({
      ruleId: 'preset:older-releases',
      ruleName: 'Superseded by v0.9.2',
      action: 'markDone',
    })
    expect(matches.get('r0')).toEqual({
      ruleId: 'preset:older-releases',
      ruleName: 'Superseded by v0.9.2',
      action: 'markDone',
    })
  })

  it('orders multi-digit minor versions correctly (v0.10.0 > v0.9.2)', () => {
    const items = [
      createReleaseItem('r1', 'v0.9.2'),
      createReleaseItem('r2', 'v0.10.0'),
    ]

    const matches = evaluateSupersededReleases(items, createSettings())
    expect(Array.from(matches.keys())).toEqual(['r1'])
    expect(matches.get('r1')?.ruleName).toBe('Superseded by v0.10.0')
  })

  it('groups monorepo package tags separately so unrelated packages do not dismiss each other', () => {
    const items = [
      createReleaseItem('a-new', '@scope/a@1.2.0'),
      createReleaseItem('a-old', '@scope/a@1.1.0'),
      createReleaseItem('b-only', '@scope/b@0.5.0'),
      createReleaseItem('dash-a-new', 'pkg-a-v1.2.0'),
      createReleaseItem('dash-a-old', 'pkg-a-v1.1.0'),
      createReleaseItem('dash-b-only', 'pkg-b-v0.5.0'),
      createReleaseItem('slash-a-new', 'pkg-c/v2.0.0'),
      createReleaseItem('slash-a-old', 'pkg-c/v1.9.0'),
      createReleaseItem('slash-b-only', 'pkg-d/v0.1.0'),
    ]

    const matches = evaluateSupersededReleases(items, createSettings())
    expect(Array.from(matches.keys()).sort()).toEqual(['a-old', 'dash-a-old', 'slash-a-old'])
  })

  it('extracts canonical tag from subjectUrl when title differs from tag', () => {
    const items = [
      createReleaseItem('new', 'Autumn Update', {
        subjectUrl: 'https://github.com/antfu/eslint-config/releases/tag/v1.2.0',
      }),
      createReleaseItem('old', 'Summer Update', {
        subjectUrl: 'https://github.com/antfu/eslint-config/releases/tag/v1.1.0',
      }),
      createReleaseItem('scoped-new', 'Scoped Release A', {
        subjectUrl: 'https://github.com/antfu/eslint-config/releases/tag/%40scope%2Fpkg%402.0.0',
      }),
      createReleaseItem('scoped-old', 'Scoped Release A Old', {
        subjectUrl: 'https://github.com/antfu/eslint-config/releases/tag/%40scope%2Fpkg%401.9.0',
      }),
    ]

    const matches = evaluateSupersededReleases(items, createSettings())
    expect(Array.from(matches.keys()).sort()).toEqual(['old', 'scoped-old'])
    expect(matches.get('old')?.ruleName).toBe('Superseded by v1.2.0')
    expect(matches.get('scoped-old')?.ruleName).toBe('Superseded by 2.0.0')
  })

  it('keeps latest stable safe from newer prereleases while superseding older prereleases', () => {
    const items = [
      createReleaseItem('alpha2', 'v2.0.0-alpha.2'),
      createReleaseItem('alpha1', 'v2.0.0-alpha.1'),
      createReleaseItem('stable-latest', 'v1.9.0'),
      createReleaseItem('stable-old', 'v1.8.0'),
    ]

    const matches = evaluateSupersededReleases(items, createSettings())
    expect(Array.from(matches.keys()).sort()).toEqual(['alpha1', 'stable-old'])
    expect(matches.get('alpha1')?.ruleName).toBe('Superseded by v2.0.0-alpha.2')
    expect(matches.get('stable-old')?.ruleName).toBe('Superseded by v1.9.0')

    // Once stable v2.0.0 ships, it supersedes both v2.0.0-alpha.2 and v1.9.0
    const withStable2 = [
      createReleaseItem('stable2', 'v2.0.0'),
      ...items,
    ]
    const matches2 = evaluateSupersededReleases(withStable2, createSettings())
    expect(Array.from(matches2.keys()).sort()).toEqual([
      'alpha1',
      'alpha2',
      'stable-latest',
      'stable-old',
    ])
    expect(matches2.get('alpha2')?.ruleName).toBe('Superseded by v2.0.0')
    expect(matches2.get('stable-latest')?.ruleName).toBe('Superseded by v2.0.0')
  })

  it('respects pinned bypass while allowing a pinned newer release to supersede unpinned older releases', () => {
    const items = [
      createReleaseItem('latest-pinned', 'v0.9.2', { pinned: true }),
      createReleaseItem('mid-pinned', 'v0.9.1', { pinned: true }),
      createReleaseItem('old-unpinned', 'v0.9.0', { pinned: false }),
    ]

    const matches = evaluateSupersededReleases(items, createSettings())
    expect(Array.from(matches.keys())).toEqual(['old-unpinned'])
    expect(matches.get('old-unpinned')?.ruleName).toBe('Superseded by v0.9.2')
  })

  it('ignores non-release items, different repos, non-semver releases, and disabled settings', () => {
    const items = [
      createReleaseItem('r-other-repo', 'v0.9.2', { repoFullName: 'antfu/unocss', repoName: 'unocss' }),
      createReleaseItem('r-main', 'v0.9.1'),
      createReleaseItem('r-non-semver-1', 'Autumn Release'),
      createReleaseItem('r-non-semver-2', 'Nightly build 2026-12-22'),
      createItem({ id: 'issue-old', title: 'v0.9.0', subjectKind: 'issue' }),
      createItem({ id: 'issue-new', title: 'v0.9.9', subjectKind: 'issue' }),
    ]

    expect(evaluateSupersededReleases(items, createSettings()).size).toBe(0)

    const comparable = [
      createReleaseItem('r2', 'v0.9.2'),
      createReleaseItem('r1', 'v0.9.1'),
    ]
    expect(evaluateSupersededReleases(comparable, createSettings({ autoDismissEnabled: false })).size).toBe(0)
    expect(evaluateSupersededReleases(comparable, createSettings({
      presets: { ...DEFAULT_SETTINGS.presets, olderReleases: false },
    })).size).toBe(0)
  })
})
