import type { NotificationItem, ThreadSummary } from './types'
import { describe, expect, it, vi } from 'vitest'
import { SUMMARY_TTL_MS } from './constants'
import {
  computePreviewCardBounds,
  formatLabelColors,
  formatPreviewCardShadow,
  getSummaryCacheKey,
  HoverIntentController,
  isSummaryCacheFresh,
  PREVIEW_CARD_DEFAULT_WIDTH,
  PREVIEW_CARD_GAP,
  PREVIEW_CARD_SHADOW_LAYERS,
  PREVIEW_SHADOW_PADDING,
  PREVIEW_VIEWPORT_MARGIN,
  truncateSummaryText,
} from './hover-preview'

function makeItem(overrides: Partial<NotificationItem> = {}): NotificationItem {
  return {
    id: 'n1',
    repoOwner: 'antfu',
    repoName: 'unocss',
    repoFullName: 'antfu/unocss',
    title: 'feat: add hover summary card',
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

describe('computePreviewCardBounds', () => {
  it('positions the card to the right of the sidebar without overlapping sidebar controls', () => {
    const layout = computePreviewCardBounds({
      anchor: {
        rowTop: 180,
        rowHeight: 56,
        sidebarWidth: 360,
        viewportWidth: 1440,
        viewportHeight: 900,
      },
      cardHeight: 240,
    })

    expect(layout).not.toBeNull()
    expect(layout!.cardX).toBe(360 + PREVIEW_CARD_GAP)
    expect(layout!.cardY).toBe(174)
    expect(layout!.cardWidth).toBe(PREVIEW_CARD_DEFAULT_WIDTH)
    expect(layout!.cardHeight).toBe(240)
    // Shadow padding on the left must never intrude into x < sidebarWidth
    expect(layout!.viewBounds.x).toBeGreaterThanOrEqual(360)
    // Interior cards must receive the full unclipped shadow padding on all 4 sides
    expect(layout!.padding).toEqual(PREVIEW_SHADOW_PADDING)
  })

  it('allocates enough shadow padding and sidebar gap for the full 3-sigma blur on every side', () => {
    expect(PREVIEW_SHADOW_PADDING.left).toBeLessThanOrEqual(PREVIEW_CARD_GAP)
    expect(PREVIEW_SHADOW_PADDING.top).toBeLessThanOrEqual(PREVIEW_VIEWPORT_MARGIN)

    for (const { offsetX, offsetY, blur, spread } of PREVIEW_CARD_SHADOW_LAYERS) {
      const fullBlurRadius = Math.ceil(blur * 1.5 + spread)
      expect(PREVIEW_SHADOW_PADDING.top).toBeGreaterThanOrEqual(fullBlurRadius - offsetY)
      expect(PREVIEW_SHADOW_PADDING.right).toBeGreaterThanOrEqual(fullBlurRadius + offsetX)
      expect(PREVIEW_SHADOW_PADDING.bottom).toBeGreaterThanOrEqual(fullBlurRadius + offsetY)
      expect(PREVIEW_SHADOW_PADDING.left).toBeGreaterThanOrEqual(fullBlurRadius - offsetX)
    }

    expect(formatPreviewCardShadow('light')).toContain('px')
    expect(formatPreviewCardShadow('dark')).not.toBe(formatPreviewCardShadow('light'))
  })

  it('clamps vertically near the top and bottom edges of the viewport', () => {
    const nearTop = computePreviewCardBounds({
      anchor: {
        rowTop: 2,
        rowHeight: 52,
        sidebarWidth: 320,
        viewportWidth: 1200,
        viewportHeight: 700,
      },
      cardHeight: 220,
    })
    expect(nearTop).not.toBeNull()
    expect(nearTop!.cardY).toBe(PREVIEW_VIEWPORT_MARGIN)
    expect(nearTop!.viewBounds.y).toBeGreaterThanOrEqual(0)

    const nearBottom = computePreviewCardBounds({
      anchor: {
        rowTop: 640,
        rowHeight: 52,
        sidebarWidth: 320,
        viewportWidth: 1200,
        viewportHeight: 700,
      },
      cardHeight: 280,
    })
    expect(nearBottom).not.toBeNull()
    expect(nearBottom!.cardY).toBe(700 - PREVIEW_VIEWPORT_MARGIN - 280)
    expect(nearBottom!.viewBounds.y + nearBottom!.viewBounds.height).toBeLessThanOrEqual(700)
  })

  it('shrinks width on narrow right panes and returns null when there is not enough room', () => {
    const narrow = computePreviewCardBounds({
      anchor: {
        rowTop: 120,
        rowHeight: 52,
        sidebarWidth: 500,
        viewportWidth: 800,
        viewportHeight: 700,
      },
      cardHeight: 200,
    })
    expect(narrow).not.toBeNull()
    expect(narrow!.cardWidth).toBe(800 - (500 + PREVIEW_CARD_GAP) - PREVIEW_VIEWPORT_MARGIN)

    const collapsed = computePreviewCardBounds({
      anchor: {
        rowTop: 120,
        rowHeight: 52,
        sidebarWidth: 700,
        viewportWidth: 800,
        viewportHeight: 700,
      },
      cardHeight: 200,
    })
    expect(collapsed).toBeNull()
  })
})

describe('truncateSummaryText', () => {
  it('returns undefined for empty or whitespace-only text', () => {
    expect(truncateSummaryText(undefined)).toBeUndefined()
    expect(truncateSummaryText(null)).toBeUndefined()
    expect(truncateSummaryText('   \n\t  ')).toBeUndefined()
  })

  it('normalizes whitespace and keeps short text intact', () => {
    expect(truncateSummaryText('Hello   world\r\n\r\n\r\nSecond   paragraph  ')).toBe('Hello world\n\nSecond paragraph')
  })

  it('truncates long text cleanly at a word boundary with an ellipsis', () => {
    const text = 'This pull request introduces a native floating preview overlay that renders above the embedded GitHub browser pane without stealing keyboard focus.'
    const truncated = truncateSummaryText(text, 64)
    expect(truncated).toBeDefined()
    expect(truncated!.endsWith('…')).toBe(true)
    expect(truncated!.length).toBeLessThanOrEqual(65)
    expect(truncated).toBe('This pull request introduces a native floating preview overlay…')
  })
})

describe('summary cache key & freshness', () => {
  it('generates cache keys for numbered issues, PRs, and discussions, including URL fallback', () => {
    expect(getSummaryCacheKey(makeItem())).toBe('antfu/unocss#pull_request#42')
    expect(getSummaryCacheKey(makeItem({
      subjectKind: 'issue',
      subjectNumber: undefined,
      subjectUrl: 'https://github.com/antfu/unocss/issues/105',
    }))).toBe('antfu/unocss#issue#105')
    expect(getSummaryCacheKey(makeItem({
      subjectKind: 'discussion',
      subjectNumber: 9,
    }))).toBe('antfu/unocss#discussion#9')
  })

  it('returns null for non-enrichable notification kinds', () => {
    expect(getSummaryCacheKey(makeItem({ subjectKind: 'release' }))).toBeNull()
    expect(getSummaryCacheKey(makeItem({ subjectKind: 'check_suite' }))).toBeNull()
    expect(getSummaryCacheKey(makeItem({ subjectKind: 'commit' }))).toBeNull()
    expect(getSummaryCacheKey(makeItem({ subjectKind: 'security_alert' }))).toBeNull()
    expect(getSummaryCacheKey(makeItem({ subjectKind: 'repo' }))).toBeNull()
  })

  it('enforces TTL and updatedAt matching, while caching merged PRs permanently', () => {
    const now = 1_700_000_000_000
    const openSummary: ThreadSummary = {
      state: 'open',
      updatedAt: '2026-12-22T10:00:00.000Z',
      labels: [],
      commentCount: 2,
      fetchedAt: now,
    }

    expect(isSummaryCacheFresh(openSummary, '2026-12-22T10:00:00.000Z', now + SUMMARY_TTL_MS - 1)).toBe(true)
    expect(isSummaryCacheFresh(openSummary, '2026-12-22T10:00:00.000Z', now + SUMMARY_TTL_MS)).toBe(false)
    expect(isSummaryCacheFresh(openSummary, '2026-12-22T11:00:00.000Z', now + 1000)).toBe(false)

    const mergedSummary: ThreadSummary = {
      ...openSummary,
      state: 'merged',
    }
    expect(isSummaryCacheFresh(mergedSummary, '2026-12-22T10:00:00.000Z', now + SUMMARY_TTL_MS * 100)).toBe(true)
    expect(isSummaryCacheFresh(mergedSummary, '2026-12-23T12:00:00.000Z', now + SUMMARY_TTL_MS * 100)).toBe(true)
  })
})

describe('formatLabelColors', () => {
  it('adapts valid hex colors for light and dark themes and handles invalid hex safely', () => {
    const light = formatLabelColors('d73a4a', 'light')
    const dark = formatLabelColors('#d73a4a', 'dark')
    expect(light.background).toContain('rgba(215, 58, 74')
    expect(dark.background).toContain('rgba(215, 58, 74')
    expect(dark.color).not.toBe(light.color)

    const fallback = formatLabelColors('not-a-hex', 'dark')
    expect(fallback.color).toBe('#c9d1d9')
  })
})

describe('hoverIntentController', () => {
  it('shows immediately, fetches only after hover intent delay, and cancels fetch on early leave', () => {
    vi.useFakeTimers()
    try {
      const onShow = vi.fn()
      const onFetchIntent = vi.fn()
      const onHide = vi.fn()
      const controller = new HoverIntentController<{ id: string }>(
        { onShow, onFetchIntent, onHide },
        { intentDelayMs: 380, leaveGraceMs: 20 },
      )

      const s1 = controller.enter({ id: 'a' })
      expect(onShow).toHaveBeenCalledTimes(1)
      expect(onFetchIntent).not.toHaveBeenCalled()
      expect(controller.isSessionActive(s1, 'a')).toBe(true)

      // Leave before intent delay expires
      vi.advanceTimersByTime(200)
      controller.leaveRow('a')
      vi.advanceTimersByTime(400)
      expect(onFetchIntent).not.toHaveBeenCalled()
      expect(onHide).toHaveBeenCalledTimes(1)

      // Stay hovered past intent delay
      const s2 = controller.enter({ id: 'b' })
      vi.advanceTimersByTime(379)
      expect(onFetchIntent).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(onFetchIntent).toHaveBeenCalledTimes(1)
      expect(onFetchIntent).toHaveBeenCalledWith({ id: 'b' }, s2)
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('transitions smoothly between adjacent rows without firing onHide', () => {
    vi.useFakeTimers()
    try {
      const onShow = vi.fn()
      const onFetchIntent = vi.fn()
      const onHide = vi.fn()
      const controller = new HoverIntentController<{ id: string }>(
        { onShow, onFetchIntent, onHide },
        { intentDelayMs: 380, leaveGraceMs: 20 },
      )

      controller.enter({ id: 'a' })
      controller.leaveRow('a')
      vi.advanceTimersByTime(10)
      controller.enter({ id: 'b' })
      vi.advanceTimersByTime(50)

      expect(onHide).not.toHaveBeenCalled()
      expect(onShow).toHaveBeenCalledTimes(2)
      expect(controller.currentItemId).toBe('b')

      // Explicit hide cancels everything immediately
      controller.hideImmediately()
      expect(onHide).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(500)
      expect(onFetchIntent).not.toHaveBeenCalled()
    }
    finally {
      vi.useRealTimers()
    }
  })
})
