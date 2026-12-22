import type { BrowserBounds, HoverPreviewAnchor, NotificationItem, ThreadSummary } from './types'
import { HOVER_INTENT_DELAY_MS, SUMMARY_TTL_MS } from './constants'
import { resolveSubjectNumber } from './url'

export interface PreviewShadowPadding {
  top: number
  right: number
  bottom: number
  left: number
}

interface PreviewShadowLayer {
  offsetX: number
  offsetY: number
  blur: number
  spread: number
  lightColor: string
  darkColor: string
}

/**
 * Skia/Chromium Gaussian box-shadow blur uses sigma = blur / 2 and decays to zero at ~3 * sigma (1.5 * blur).
 * Negative spread keeps the elevation crisp beneath the card without spilling over the sidebar boundary.
 */
export const PREVIEW_CARD_SHADOW_LAYERS: readonly PreviewShadowLayer[] = [
  {
    offsetX: 0,
    offsetY: 6,
    blur: 12,
    spread: -3,
    lightColor: 'rgba(15, 23, 42, 0.14)',
    darkColor: 'rgba(0, 0, 0, 0.48)',
  },
  {
    offsetX: 0,
    offsetY: 2,
    blur: 5,
    spread: -1,
    lightColor: 'rgba(15, 23, 42, 0.08)',
    darkColor: 'rgba(0, 0, 0, 0.28)',
  },
]

const SHADOW_BLEED_MULTIPLIER = 1.5
const SHADOW_SAFETY_BUFFER = 1

function computeShadowPadding(layers: readonly PreviewShadowLayer[]): PreviewShadowPadding {
  let top = 0
  let right = 0
  let bottom = 0
  let left = 0
  for (const { offsetX, offsetY, blur, spread } of layers) {
    const radius = Math.ceil(blur * SHADOW_BLEED_MULTIPLIER + spread)
    top = Math.max(top, radius - offsetY)
    right = Math.max(right, radius + offsetX)
    bottom = Math.max(bottom, radius + offsetY)
    left = Math.max(left, radius - offsetX)
  }
  return {
    top: top + SHADOW_SAFETY_BUFFER,
    right: right + SHADOW_SAFETY_BUFFER,
    bottom: bottom + SHADOW_SAFETY_BUFFER,
    left: left + SHADOW_SAFETY_BUFFER,
  }
}

export function formatPreviewCardShadow(theme: 'light' | 'dark'): string {
  return PREVIEW_CARD_SHADOW_LAYERS
    .map((layer) => {
      const color = theme === 'dark'
        ? layer.darkColor
        : layer.lightColor
      return `${layer.offsetX}px ${layer.offsetY}px ${layer.blur}px ${layer.spread}px ${color}`
    })
    .join(', ')
}

export const PREVIEW_CARD_DEFAULT_WIDTH = 368
const PREVIEW_CARD_MIN_WIDTH = 220
const PREVIEW_CARD_MIN_HEIGHT = 120
const PREVIEW_CARD_MAX_HEIGHT = 520
export const PREVIEW_SHADOW_PADDING: PreviewShadowPadding = computeShadowPadding(PREVIEW_CARD_SHADOW_LAYERS)
export const PREVIEW_CARD_GAP = PREVIEW_SHADOW_PADDING.left
export const PREVIEW_VIEWPORT_MARGIN = 10

export interface PreviewCardLayoutInput {
  anchor: HoverPreviewAnchor
  cardHeight: number
  preferredWidth?: number
  gap?: number
  margin?: number
  shadowPadding?: PreviewShadowPadding
}

export interface PreviewCardLayout {
  cardWidth: number
  cardHeight: number
  cardX: number
  cardY: number
  viewBounds: BrowserBounds
  padding: PreviewShadowPadding
}

export function getSummaryCacheKey(
  item: Pick<NotificationItem, 'repoOwner' | 'repoName' | 'subjectKind' | 'subjectNumber' | 'subjectUrl' | 'apiSubjectUrl'>,
): string | null {
  if (item.subjectKind !== 'issue' && item.subjectKind !== 'pull_request' && item.subjectKind !== 'discussion')
    return null
  const owner = item.repoOwner.trim().toLowerCase()
  const name = item.repoName.trim().toLowerCase()
  if (!owner || !name)
    return null
  const number = resolveSubjectNumber(item)
  if (!number)
    return null
  return `${owner}/${name}#${item.subjectKind}#${number}`
}

export function getSummaryVersionedKey(baseKey: string, updatedAt: string): string {
  return `${baseKey}:${updatedAt}`
}

export function isSummaryCacheFresh(
  cached: ThreadSummary | null | undefined,
  itemUpdatedAt: string,
  now = Date.now(),
): boolean {
  if (!cached)
    return false
  if (cached.state === 'merged')
    return true
  if (cached.updatedAt !== itemUpdatedAt)
    return false
  return now - cached.fetchedAt < SUMMARY_TTL_MS
}

export function truncateSummaryText(raw: string | null | undefined, maxChars = 360): string | undefined {
  if (!raw)
    return undefined

  const normalized = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  if (!normalized)
    return undefined

  if (normalized.length <= maxChars)
    return normalized

  const slice = normalized.slice(0, maxChars)
  const lastSpace = Math.max(slice.lastIndexOf(' '), slice.lastIndexOf('\n'))
  const minBoundary = Math.floor(maxChars * 0.7)
  const cut = lastSpace >= minBoundary
    ? slice.slice(0, lastSpace)
    : slice

  return `${cut.replace(/[\s,.;:!?-]+$/, '')}…`
}

export function computePreviewCardBounds(input: PreviewCardLayoutInput): PreviewCardLayout | null {
  const {
    anchor,
    preferredWidth = PREVIEW_CARD_DEFAULT_WIDTH,
    gap = PREVIEW_CARD_GAP,
    margin = PREVIEW_VIEWPORT_MARGIN,
    shadowPadding = PREVIEW_SHADOW_PADDING,
  } = input

  const viewportWidth = Math.max(0, Math.round(anchor.viewportWidth))
  const viewportHeight = Math.max(0, Math.round(anchor.viewportHeight))
  const sidebarWidth = Math.max(0, Math.round(anchor.sidebarWidth))

  const cardX = sidebarWidth + gap
  const availableWidth = viewportWidth - cardX - margin
  if (availableWidth < PREVIEW_CARD_MIN_WIDTH)
    return null

  const cardWidth = Math.min(preferredWidth, availableWidth)
  const maxAllowedHeight = Math.min(
    PREVIEW_CARD_MAX_HEIGHT,
    Math.max(PREVIEW_CARD_MIN_HEIGHT, viewportHeight - margin * 2),
  )
  const cardHeight = Math.min(
    maxAllowedHeight,
    Math.max(PREVIEW_CARD_MIN_HEIGHT, Math.ceil(input.cardHeight)),
  )

  const idealY = Math.round(anchor.rowTop) - 6
  const maxCardY = Math.max(margin, viewportHeight - margin - cardHeight)
  const cardY = Math.min(maxCardY, Math.max(margin, idealY))

  // Keep left view edge >= sidebarWidth so shadow padding never overlaps sidebar controls
  const padLeft = Math.min(shadowPadding.left, Math.max(0, cardX - sidebarWidth))
  const padTop = Math.min(shadowPadding.top, Math.max(0, cardY))
  const padRight = Math.min(shadowPadding.right, Math.max(0, viewportWidth - (cardX + cardWidth)))
  const padBottom = Math.min(shadowPadding.bottom, Math.max(0, viewportHeight - (cardY + cardHeight)))

  return {
    cardWidth,
    cardHeight,
    cardX,
    cardY,
    padding: {
      top: padTop,
      right: padRight,
      bottom: padBottom,
      left: padLeft,
    },
    viewBounds: {
      x: cardX - padLeft,
      y: cardY - padTop,
      width: cardWidth + padLeft + padRight,
      height: cardHeight + padTop + padBottom,
    },
  }
}

export interface LabelColorStyle {
  background: string
  border: string
  color: string
}

const HEX_COLOR_RE = /^[0-9a-f]{6}$/i

export function formatLabelColors(rawHex: string, theme: 'light' | 'dark'): LabelColorStyle {
  const cleaned = rawHex.replace(/^#/, '').trim()
  if (!HEX_COLOR_RE.test(cleaned)) {
    return theme === 'dark'
      ? { background: 'rgba(139, 148, 158, 0.18)', border: 'rgba(139, 148, 158, 0.35)', color: '#c9d1d9' }
      : { background: 'rgba(110, 118, 129, 0.12)', border: 'rgba(110, 118, 129, 0.25)', color: '#57606a' }
  }

  const r = Number.parseInt(cleaned.slice(0, 2), 16)
  const g = Number.parseInt(cleaned.slice(2, 4), 16)
  const b = Number.parseInt(cleaned.slice(4, 6), 16)

  if (theme === 'dark') {
    const lr = Math.min(255, Math.round(r + (255 - r) * 0.42))
    const lg = Math.min(255, Math.round(g + (255 - g) * 0.42))
    const lb = Math.min(255, Math.round(b + (255 - b) * 0.42))
    return {
      background: `rgba(${r}, ${g}, ${b}, 0.2)`,
      border: `rgba(${lr}, ${lg}, ${lb}, 0.38)`,
      color: `rgb(${lr}, ${lg}, ${lb})`,
    }
  }

  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  const darkenFactor = luminance > 0.65
    ? 0.55
    : luminance > 0.45
      ? 0.72
      : 0.88
  const dr = Math.round(r * darkenFactor)
  const dg = Math.round(g * darkenFactor)
  const db = Math.round(b * darkenFactor)

  return {
    background: `rgba(${r}, ${g}, ${b}, 0.14)`,
    border: `rgba(${r}, ${g}, ${b}, 0.34)`,
    color: `rgb(${dr}, ${dg}, ${db})`,
  }
}

export interface HoverIntentTimers {
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimeout: (id: ReturnType<typeof setTimeout>) => void
}

export interface HoverIntentCallbacks<TItem extends { id: string }> {
  onShow: (item: TItem, sessionId: number) => void
  onFetchIntent: (item: TItem, sessionId: number) => void
  onHide: () => void
}

const ROW_LEAVE_GRACE_MS = 20

export class HoverIntentController<TItem extends { id: string }> {
  private sessionId = 0
  private activeItemId: string | null = null
  private visible = false
  private intentTimer: ReturnType<typeof setTimeout> | null = null
  private leaveTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    private readonly callbacks: HoverIntentCallbacks<TItem>,
    private readonly options: {
      intentDelayMs?: number
      leaveGraceMs?: number
      timers?: HoverIntentTimers
    } = {},
  ) {}

  private get timers(): HoverIntentTimers {
    return this.options.timers ?? {
      setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
      clearTimeout: id => globalThis.clearTimeout(id),
    }
  }

  get currentSessionId(): number {
    return this.sessionId
  }

  get currentItemId(): string | null {
    return this.activeItemId
  }

  isSessionActive(sessionId: number, itemId: string): boolean {
    return this.sessionId === sessionId && this.activeItemId === itemId
  }

  enter(item: TItem, shouldScheduleFetch = true): number {
    this.clearLeaveTimer()
    this.clearIntentTimer()

    this.sessionId++
    const sessionId = this.sessionId
    this.activeItemId = item.id
    this.visible = true

    this.callbacks.onShow(item, sessionId)

    if (shouldScheduleFetch)
      this.scheduleFetch(item, sessionId)

    return sessionId
  }

  scheduleFetch(item: TItem, sessionId: number): void {
    this.clearIntentTimer()
    if (!this.isSessionActive(sessionId, item.id))
      return

    const delay = this.options.intentDelayMs ?? HOVER_INTENT_DELAY_MS
    this.intentTimer = this.timers.setTimeout(() => {
      this.intentTimer = null
      if (!this.isSessionActive(sessionId, item.id))
        return
      this.callbacks.onFetchIntent(item, sessionId)
    }, delay)
  }

  leaveRow(itemId: string): void {
    if (this.activeItemId !== itemId)
      return

    this.clearIntentTimer()
    this.clearLeaveTimer()

    const grace = this.options.leaveGraceMs ?? ROW_LEAVE_GRACE_MS
    this.leaveTimer = this.timers.setTimeout(() => {
      this.leaveTimer = null
      if (this.activeItemId === itemId)
        this.hideImmediately()
    }, grace)
  }

  hideImmediately(): void {
    this.clearIntentTimer()
    this.clearLeaveTimer()
    this.sessionId++
    this.activeItemId = null
    if (this.visible) {
      this.visible = false
      this.callbacks.onHide()
    }
  }

  private clearIntentTimer(): void {
    if (this.intentTimer !== null) {
      this.timers.clearTimeout(this.intentTimer)
      this.intentTimer = null
    }
  }

  private clearLeaveTimer(): void {
    if (this.leaveTimer !== null) {
      this.timers.clearTimeout(this.leaveTimer)
      this.leaveTimer = null
    }
  }
}
