// @env node
import type { BrowserBounds, BrowserLoadError } from '../shared/types'

export const ERR_ABORTED = -3

interface TransitionSnapshot {
  transitioning: boolean
  loadError: BrowserLoadError | null
  generation: number
  targetUrl: string | null
}

type OpenUrlAction
  = | { kind: 'noop' }
    | { kind: 'in-page', url: string }
    | { kind: 'load', url: string, generation: number }

interface StopLoadingResult {
  shouldClearLoading: boolean
  transitionCompleted: boolean
}

export function normalizeUrl(raw: string): string {
  try {
    return new URL(raw).href
  }
  catch {
    return raw
  }
}

export function getDocumentKey(raw: string): string | null {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
      return null
    return `${parsed.host.toLowerCase()}${parsed.pathname}${parsed.search}`
  }
  catch {
    return null
  }
}

export function isSameDocument(a: string, b: string): boolean {
  const keyA = getDocumentKey(a)
  const keyB = getDocumentKey(b)
  return keyA !== null && keyA === keyB
}

export function isSameUrl(a: string, b: string): boolean {
  return normalizeUrl(a) === normalizeUrl(b)
}

function isHttpUrl(raw: string): boolean {
  return raw.startsWith('http://') || raw.startsWith('https://')
}

function extractLoadErrorInfo(error: unknown): { code: number, description: string, aborted: boolean } {
  if (error && typeof error === 'object') {
    const record = error as { errno?: unknown, code?: unknown, message?: unknown }
    const errno = typeof record.errno === 'number'
      ? record.errno
      : -1
    const codeStr = typeof record.code === 'string'
      ? record.code
      : ''
    const aborted = errno === ERR_ABORTED || codeStr === 'ERR_ABORTED'
    const description = codeStr
      || (typeof record.message === 'string' && record.message)
      || `Error ${errno}`
    return { code: errno, description, aborted }
  }
  const message = typeof error === 'string'
    ? error
    : 'Failed to load page'
  return {
    code: -1,
    description: message,
    aborted: message.includes('ERR_ABORTED'),
  }
}

export function computeBrowserViewVisible(
  layoutVisible: boolean,
  bounds: BrowserBounds,
  transition: Pick<TransitionSnapshot, 'transitioning' | 'loadError'>,
): boolean {
  return layoutVisible
    && bounds.width > 0
    && bounds.height > 0
    && !transition.transitioning
    && transition.loadError === null
}

export class BrowserTransitionController {
  private generation = 0
  private active = false
  private started = false
  private committed = false
  private targetUrl: string | null = null
  private lastCompletedRequestedUrl: string | null = null
  private loadError: BrowserLoadError | null = null

  getSnapshot(): TransitionSnapshot {
    return {
      transitioning: this.active,
      loadError: this.loadError
        ? { ...this.loadError }
        : null,
      generation: this.generation,
      targetUrl: this.targetUrl,
    }
  }

  isActive(): boolean {
    return this.active
  }

  isStarted(): boolean {
    return this.active && this.started
  }

  isCommitted(): boolean {
    return this.active && this.committed
  }

  getTargetUrl(): string | null {
    return this.targetUrl
  }

  getLoadError(): BrowserLoadError | null {
    return this.loadError
      ? { ...this.loadError }
      : null
  }

  clearError(): void {
    this.loadError = null
  }

  reset(): void {
    this.generation += 1
    this.active = false
    this.started = false
    this.committed = false
    this.targetUrl = null
    this.lastCompletedRequestedUrl = null
    this.loadError = null
  }

  beginOpenUrl(
    url: string,
    currentLoadedUrl: string,
    isLoadingMainFrame: boolean,
    force = false,
  ): OpenUrlAction {
    if (!force && this.active && this.targetUrl !== null && isSameUrl(this.targetUrl, url)) {
      return { kind: 'noop' }
    }

    if (!force && !this.active && this.loadError === null && !isLoadingMainFrame) {
      if (
        isSameUrl(currentLoadedUrl, url)
        || (this.lastCompletedRequestedUrl !== null && isSameUrl(this.lastCompletedRequestedUrl, url))
      ) {
        return { kind: 'noop' }
      }
      if (isSameDocument(currentLoadedUrl, url)) {
        return { kind: 'in-page', url }
      }
    }

    this.generation += 1
    this.active = true
    this.started = false
    this.committed = false
    this.targetUrl = url
    this.loadError = null
    this.lastCompletedRequestedUrl = null

    return {
      kind: 'load',
      url,
      generation: this.generation,
    }
  }

  onDidStartNavigation(url: string, isSameDocumentNav: boolean, isMainFrame: boolean): void {
    if (!isMainFrame || isSameDocumentNav || !this.active || this.started || this.targetUrl === null)
      return

    if (isSameDocument(url, this.targetUrl)) {
      this.started = true
    }
  }

  onDidNavigate(url: string): boolean {
    if (!this.active) {
      // Chromium navigates to chrome-error://chromewebdata/ right after did-fail-load;
      // preserve our clean error state instead of clearing it for the built-in error page.
      if (this.loadError !== null && !isHttpUrl(url))
        return false
      this.lastCompletedRequestedUrl = null
      this.loadError = null
      return false
    }

    if (!this.started)
      return false

    this.committed = true
    return true
  }

  onDidNavigateInPage(url: string, isMainFrame: boolean): boolean {
    if (!isMainFrame || !this.active || this.targetUrl === null)
      return false

    if (isSameDocument(url, this.targetUrl)) {
      this.finishActiveTransition(true)
      return true
    }
    return false
  }

  canRevealOnDomReady(): number | null {
    if (this.active && this.committed)
      return this.generation
    return null
  }

  completeTransition(generation: number): boolean {
    if (!this.active || this.generation !== generation)
      return false
    this.finishActiveTransition(true)
    return true
  }

  onDidFailLoad(
    errorCode: number,
    errorDescription: string,
    validatedUrl: string,
    isMainFrame: boolean,
  ): boolean {
    if (!isMainFrame || errorCode === ERR_ABORTED || !this.active)
      return false

    // Ignore a late failure from a superseded item before the new target has started
    if (
      !this.started
      && this.targetUrl !== null
      && validatedUrl
      && !isSameDocument(validatedUrl, this.targetUrl)
    ) {
      return false
    }

    this.failActiveTransition(
      this.targetUrl ?? validatedUrl,
      errorCode,
      errorDescription || `Error ${errorCode}`,
    )
    return true
  }

  onDidStopLoading(): StopLoadingResult {
    if (!this.active) {
      return { shouldClearLoading: true, transitionCompleted: false }
    }

    // Aborted previous load finished stopping before the new target committed; stay loading.
    if (!this.committed) {
      return { shouldClearLoading: false, transitionCompleted: false }
    }

    this.finishActiveTransition(true)
    return { shouldClearLoading: true, transitionCompleted: true }
  }

  onLoadUrlRejected(generation: number, error: unknown, isLoadingMainFrame: boolean): boolean {
    if (!this.active || this.generation !== generation)
      return false

    const info = extractLoadErrorInfo(error)
    if (info.aborted) {
      if (isLoadingMainFrame)
        return false
      // Current generation was aborted (e.g. will-navigate opened external URL) and nothing is loading
      this.finishActiveTransition(false)
      return true
    }

    this.failActiveTransition(this.targetUrl ?? '', info.code, info.description)
    return true
  }

  private finishActiveTransition(rememberRequestedUrl: boolean): void {
    this.lastCompletedRequestedUrl = rememberRequestedUrl ? this.targetUrl : null
    this.active = false
    this.started = false
    this.committed = false
    this.targetUrl = null
    this.loadError = null
  }

  private failActiveTransition(url: string, code: number, description: string): void {
    this.loadError = { url, code, description }
    this.active = false
    this.started = false
    this.committed = false
    this.targetUrl = null
    this.lastCompletedRequestedUrl = null
  }
}
