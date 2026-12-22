import { describe, expect, it } from 'vitest'
import {
  apiUrlToWebUrl,
  isGitHubUrl,
  resolveNotificationWebUrl,
  resolveSubjectNumber,
  stripNotificationReferrer,
} from './url'

describe('url helpers', () => {
  it('strips notification_referrer_id while preserving other params and hashes', () => {
    expect(
      stripNotificationReferrer('https://github.com/antfu/unocss/issues/1?notification_referrer_id=abc&tab=1#issuecomment-5'),
    ).toBe('https://github.com/antfu/unocss/issues/1?tab=1#issuecomment-5')
  })

  it('converts GitHub API URLs to web URLs', () => {
    expect(apiUrlToWebUrl('https://api.github.com/repos/antfu/unocss/pulls/123'))
      .toBe('https://github.com/antfu/unocss/pull/123')
    expect(apiUrlToWebUrl('https://api.github.com/repos/antfu/unocss/issues/45'))
      .toBe('https://github.com/antfu/unocss/issues/45')
    expect(apiUrlToWebUrl('https://api.github.com/repos/antfu/unocss/commits/deadbeef'))
      .toBe('https://github.com/antfu/unocss/commit/deadbeef')
  })

  it('resolves notification subjects to clean web URLs', () => {
    expect(resolveNotificationWebUrl({
      repoOwner: 'vitejs',
      repoName: 'vite',
      subjectKind: 'pull_request',
      subjectNumber: 99,
    })).toBe('https://github.com/vitejs/vite/pull/99')

    expect(resolveNotificationWebUrl({
      repoOwner: 'vitejs',
      repoName: 'vite',
      subjectKind: 'check_suite',
    })).toBe('https://github.com/vitejs/vite/actions')
  })

  it('identifies GitHub hosts safely', () => {
    expect(isGitHubUrl('https://github.com/antfu/unocss')).toBe(true)
    expect(isGitHubUrl('https://gist.github.com/antfu/123')).toBe(true)
    expect(isGitHubUrl('https://forges.link/')).toBe(false)
    expect(isGitHubUrl('javascript:alert(1)')).toBe(false)
  })

  it('resolves subject numbers from explicit field or GitHub web/API URLs', () => {
    expect(resolveSubjectNumber({
      subjectNumber: 42,
      subjectUrl: 'https://github.com/made-in-common/icones/pull/99',
    })).toBe(42)

    expect(resolveSubjectNumber({
      subjectUrl: 'https://github.com/made-in-common/icones/pull/123/files',
    })).toBe(123)

    expect(resolveSubjectNumber({
      subjectUrl: 'https://github.com/made-in-common/icones/issues/45#issuecomment-1',
    })).toBe(45)

    expect(resolveSubjectNumber({
      subjectUrl: 'https://github.com/made-in-common/icones/discussions/78?tab=1',
    })).toBe(78)

    expect(resolveSubjectNumber({
      subjectUrl: 'https://github.com/made-in-common/icones',
      apiSubjectUrl: 'https://api.github.com/repos/made-in-common/icones/pulls/321',
    })).toBe(321)

    expect(resolveSubjectNumber({
      subjectUrl: 'https://github.com/made-in-common/icones/releases/tag/v1.0.0',
      apiSubjectUrl: 'https://api.github.com/repos/made-in-common/icones/releases/987654',
    })).toBeUndefined()

    expect(resolveSubjectNumber({
      subjectUrl: 'https://github.com/made-in-common/icones/commit/deadbeef',
    })).toBeUndefined()

    expect(resolveSubjectNumber({
      subjectUrl: 'https://github.com/made-in-common/icones/actions',
    })).toBeUndefined()

    expect(resolveSubjectNumber({
      subjectNumber: 0,
      subjectUrl: 'not-a-url',
    })).toBeUndefined()
  })
})
