import type { NotificationItem, ThreadSummary } from '../shared/types'
import { describe, expect, it } from 'vitest'
import { PREVIEW_SHADOW_PADDING } from '../shared/hover-preview'
import { buildPreviewCardModel, buildPreviewOverlayHtml } from './preview-card-html'

function makeItem(overrides: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id: 'n1',
    repoOwner: 'antfu',
    repoName: 'unocss',
    repoFullName: 'antfu/unocss',
    title: 'feat: native hover summary card',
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

describe('buildPreviewCardModel', () => {
  it('builds a loading local-metadata model before lazy summary arrives', () => {
    const model = buildPreviewCardModel(
      makeItem({
        enrichment: {
          state: 'open',
          author: { login: 'antfu', avatarUrl: 'https://avatars.githubusercontent.com/u/1', isBot: false },
          participants: [],
          fetchedAt: 100,
          updatedAt: '2026-12-22T10:00:00.000Z',
        },
      }),
      null,
      true,
      'light',
      Date.parse('2026-12-22T10:05:00.000Z'),
    )

    expect(model.theme).toBe('light')
    expect(model.repoFullName).toBe('antfu/unocss')
    expect(model.subjectNumber).toBe(42)
    expect(model.iconKey).toBe('pr-open')
    expect(model.stateLabel).toBe('Open')
    expect(model.reasonLabel).toBe('review requested')
    expect(model.relativeTime).toBe('5m')
    expect(model.authorLogin).toBe('antfu')
    expect(model.loading).toBe(true)
  })

  it('hydrates full PR summary fields and sanitizes non-https avatar URLs', () => {
    const summary: ThreadSummary = {
      state: 'merged',
      author: { login: 'octocat', avatarUrl: 'javascript:alert(1)', isBot: false },
      createdAt: '2026-12-21T10:00:00.000Z',
      updatedAt: '2026-12-22T10:00:00.000Z',
      bodyExcerpt: 'Clean overlay implementation.',
      labels: [
        { name: 'feat', color: '1d76db' },
      ],
      commentCount: 3,
      additions: 120,
      deletions: 15,
      changedFiles: 4,
      reviewDecision: 'APPROVED',
      headRefName: 'feat/card',
      baseRefName: 'main',
      latestComment: {
        author: { login: 'reviewer', avatarUrl: 'https://avatars.githubusercontent.com/u/2', isBot: false },
        bodyExcerpt: 'LGTM!',
        createdAt: '2026-12-22T09:58:00.000Z',
      },
      fetchedAt: 500,
    }

    const model = buildPreviewCardModel(
      makeItem(),
      summary,
      false,
      'dark',
      Date.parse('2026-12-22T10:00:00.000Z'),
    )

    expect(model.theme).toBe('dark')
    expect(model.iconKey).toBe('pr-merged')
    expect(model.stateLabel).toBe('Merged')
    expect(model.authorAvatarUrl).toBeUndefined()
    expect(model.labels).toHaveLength(1)
    expect(model.review).toEqual({ label: 'Approved', tone: 'emerald' })
    expect(model.additions).toBe(120)
    expect(model.headRefName).toBe('feat/card')
    expect(model.latestComment?.authorLogin).toBe('reviewer')
    expect(model.latestComment?.relativeTime).toBe('2m')
    expect(model.loading).toBe(false)
  })

  it('builds clean metadata models for non-enrichable kinds', () => {
    const release = buildPreviewCardModel(
      makeItem({ subjectKind: 'release', subjectNumber: undefined, reason: 'subscribed' }),
      null,
      false,
      'light',
      Date.parse('2026-12-22T10:00:00.000Z'),
    )
    expect(release.iconKey).toBe('release')
    expect(release.stateLabel).toBe('Release')
    expect(release.reasonLabel).toBeUndefined()
    expect(release.loading).toBe(false)
  })
})

describe('buildPreviewOverlayHtml', () => {
  it('generates a self-contained HTML shell with theme tokens and __renderPreview hook', () => {
    const html = buildPreviewOverlayHtml()
    expect(html).toContain('data-theme="dark"')
    expect(html).toContain('window.__renderPreview')
    expect(html).toContain('skeleton-line')
  })

  it('keeps the overlay canvas transparent and all CSS box-shadow layers inside PREVIEW_SHADOW_PADDING', () => {
    const html = buildPreviewOverlayHtml()
    expect(html).toContain('background: transparent !important;')
    expect(html).toContain('color-scheme: normal;')
    expect(html).toContain('width: 100%;')
    expect(html).toContain('height: 100%;')

    const shadowRules = Array.from(
      html.matchAll(/--card-shadow: ([^;]+);/g),
      match => match[1].trim(),
    )
    expect(shadowRules).toHaveLength(2)

    const layerPattern = /(-?\d+(?:\.\d+)?)px\s+(-?\d+(?:\.\d+)?)px\s+(\d+(?:\.\d+)?)px(?:\s+(-?\d+(?:\.\d+)?)px)?/g
    for (const rule of shadowRules) {
      const layers = Array.from(rule.matchAll(layerPattern))
      expect(layers.length).toBeGreaterThan(0)
      for (const layer of layers) {
        const offsetX = Number(layer[1])
        const offsetY = Number(layer[2])
        const blur = Number(layer[3])
        const spread = layer[4]
          ? Number(layer[4])
          : 0
        const fullBlurRadius = Math.ceil(blur * 1.5 + spread)

        expect(PREVIEW_SHADOW_PADDING.top).toBeGreaterThanOrEqual(fullBlurRadius - offsetY)
        expect(PREVIEW_SHADOW_PADDING.right).toBeGreaterThanOrEqual(fullBlurRadius + offsetX)
        expect(PREVIEW_SHADOW_PADDING.bottom).toBeGreaterThanOrEqual(fullBlurRadius + offsetY)
        expect(PREVIEW_SHADOW_PADDING.left).toBeGreaterThanOrEqual(fullBlurRadius - offsetX)
      }
    }
  })
})
