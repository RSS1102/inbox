import { describe, expect, it } from 'vitest'
import {
  BrowserTransitionController,
  computeBrowserViewVisible,
  ERR_ABORTED,
  getDocumentKey,
  isSameDocument,
  isSameUrl,
  normalizeUrl,
} from './browser-transition'

const URL_A = 'https://github.com/antfu/inbox/issues/1'
const URL_B = 'https://github.com/antfu/inbox/pull/2'
const URL_C = 'https://github.com/antfu/inbox/discussions/3'

describe('url comparison helpers', () => {
  it('normalizes canonical URLs and compares same-document URLs across hashes and http/https upgrades', () => {
    expect(normalizeUrl('https://github.com')).toBe('https://github.com/')
    expect(getDocumentKey('https://GitHub.com/antfu/repo/issues/1#issuecomment-9')).toBe('github.com/antfu/repo/issues/1')
    expect(getDocumentKey('chrome-error://chromewebdata/')).toBeNull()
    expect(getDocumentKey('')).toBeNull()

    expect(isSameUrl(URL_A, URL_A)).toBe(true)
    expect(isSameUrl(URL_A, `${URL_A}#issuecomment-42`)).toBe(false)

    expect(isSameDocument(URL_A, `${URL_A}#issuecomment-42`)).toBe(true)
    expect(isSameDocument('http://github.com/antfu/inbox/issues/1', URL_A)).toBe(true)
    expect(isSameDocument(URL_A, `${URL_A}?tab=files`)).toBe(false)
    expect(isSameDocument(URL_A, URL_B)).toBe(false)
    expect(isSameDocument('', URL_A)).toBe(false)
  })
})

describe('computeBrowserViewVisible', () => {
  const bounds = {
    x: 360,
    y: 38,
    width: 900,
    height: 700,
  }

  it('composes layout visibility, non-zero bounds, transition state, and load errors cleanly', () => {
    expect(computeBrowserViewVisible(true, bounds, { transitioning: false, loadError: null })).toBe(true)
    expect(computeBrowserViewVisible(false, bounds, { transitioning: false, loadError: null })).toBe(false)
    expect(computeBrowserViewVisible(true, { ...bounds, width: 0 }, { transitioning: false, loadError: null })).toBe(false)
    expect(computeBrowserViewVisible(true, { ...bounds, height: 0 }, { transitioning: false, loadError: null })).toBe(false)
    expect(computeBrowserViewVisible(true, bounds, { transitioning: true, loadError: null })).toBe(false)
    expect(computeBrowserViewVisible(true, bounds, {
      transitioning: false,
      loadError: { url: URL_B, code: -106, description: 'ERR_INTERNET_DISCONNECTED' },
    })).toBe(false)
  })
})

describe('browserTransitionController', () => {
  it('hides on item switch and reveals cleanly on dom-ready after commit', () => {
    const controller = new BrowserTransitionController()

    const action = controller.beginOpenUrl(URL_B, URL_A, false)
    expect(action).toEqual({ kind: 'load', url: URL_B, generation: 1 })
    expect(controller.isActive()).toBe(true)
    expect(controller.canRevealOnDomReady()).toBeNull()

    controller.onDidStartNavigation(URL_B, false, true)
    expect(controller.isStarted()).toBe(true)
    expect(controller.canRevealOnDomReady()).toBeNull()

    expect(controller.onDidNavigate(URL_B)).toBe(true)
    expect(controller.isCommitted()).toBe(true)

    const revealGen = controller.canRevealOnDomReady()
    expect(revealGen).toBe(1)
    expect(controller.completeTransition(revealGen!)).toBe(true)
    expect(controller.isActive()).toBe(false)
    expect(controller.getLoadError()).toBeNull()

    expect(controller.onDidStopLoading()).toEqual({
      shouldClearLoading: true,
      transitionCompleted: false,
    })
  })

  it('prevents superseded navigations from prematurely revealing during rapid A -> B -> C switching', () => {
    const controller = new BrowserTransitionController()

    const actionB = controller.beginOpenUrl(URL_B, URL_A, false)
    expect(actionB).toEqual({ kind: 'load', url: URL_B, generation: 1 })
    controller.onDidStartNavigation(URL_B, false, true)

    // Switch to C before B finishes
    const actionC = controller.beginOpenUrl(URL_C, URL_A, true)
    expect(actionC).toEqual({ kind: 'load', url: URL_C, generation: 2 })
    expect(controller.isActive()).toBe(true)
    expect(controller.isStarted()).toBe(false)

    // Aborted B events must all be ignored
    expect(controller.onDidFailLoad(ERR_ABORTED, 'ERR_ABORTED', URL_B, true)).toBe(false)
    expect(controller.onDidStopLoading()).toEqual({
      shouldClearLoading: false,
      transitionCompleted: false,
    })
    expect(controller.onLoadUrlRejected(1, { errno: ERR_ABORTED, code: 'ERR_ABORTED' }, true)).toBe(false)

    // Stale B commit / dom-ready / failure arriving before C starts must also be ignored
    expect(controller.onDidNavigate(URL_B)).toBe(false)
    expect(controller.canRevealOnDomReady()).toBeNull()
    expect(controller.onDidFailLoad(-106, 'ERR_INTERNET_DISCONNECTED', URL_B, true)).toBe(false)
    expect(controller.completeTransition(1)).toBe(false)
    expect(controller.isActive()).toBe(true)

    // Now C starts, commits, and reveals
    controller.onDidStartNavigation(URL_C, false, true)
    expect(controller.onDidNavigate(URL_C)).toBe(true)
    const revealGen = controller.canRevealOnDomReady()
    expect(revealGen).toBe(2)
    expect(controller.completeTransition(revealGen!)).toBe(true)
    expect(controller.isActive()).toBe(false)
  })

  it('ignores async dom-ready CSS completion if a newer item was selected mid-await', () => {
    const controller = new BrowserTransitionController()

    controller.beginOpenUrl(URL_B, URL_A, false)
    controller.onDidStartNavigation(URL_B, false, true)
    controller.onDidNavigate(URL_B)
    const revealGenB = controller.canRevealOnDomReady()
    expect(revealGenB).toBe(1)

    // User presses j while CSS injection for B is still awaiting
    controller.beginOpenUrl(URL_C, URL_B, false)
    expect(controller.completeTransition(revealGenB!)).toBe(false)
    expect(controller.isActive()).toBe(true)
    expect(controller.getTargetUrl()).toBe(URL_C)
  })

  it('avoids reloading or getting stuck for same URL, same-document hash jumps, and duplicate in-flight clicks', () => {
    const controller = new BrowserTransitionController()

    // Exact same URL already loaded -> noop
    expect(controller.beginOpenUrl(URL_A, URL_A, false)).toEqual({ kind: 'noop' })
    expect(controller.isActive()).toBe(false)

    // Same document with different hash -> smooth in-page jump without hiding
    expect(controller.beginOpenUrl(`${URL_A}#issuecomment-7`, URL_A, false)).toEqual({
      kind: 'in-page',
      url: `${URL_A}#issuecomment-7`,
    })
    expect(controller.isActive()).toBe(false)

    // Clicking the same target while it is already transitioning -> noop (no abort)
    const loadB = controller.beginOpenUrl(URL_B, URL_A, false)
    expect(loadB).toEqual({ kind: 'load', url: URL_B, generation: 1 })
    expect(controller.beginOpenUrl(URL_B, URL_A, true)).toEqual({ kind: 'noop' })
    expect(controller.getSnapshot().generation).toBe(1)

    // Force reload still initiates a fresh generation
    const forcedB = controller.beginOpenUrl(URL_B, URL_A, true, true)
    expect(forcedB).toEqual({ kind: 'load', url: URL_B, generation: 2 })
  })

  it('handles server redirects and remembers the requested URL until user browses away in-pane', () => {
    const controller = new BrowserTransitionController()
    const issueUrl = 'https://github.com/antfu/inbox/issues/42'
    const redirectedPrUrl = 'https://github.com/antfu/inbox/pull/42'

    controller.beginOpenUrl(issueUrl, '', false)
    controller.onDidStartNavigation(issueUrl, false, true)
    expect(controller.onDidNavigate(redirectedPrUrl)).toBe(true)
    expect(controller.completeTransition(1)).toBe(true)

    // Clicking the same notification again after redirect is a noop
    expect(controller.beginOpenUrl(issueUrl, redirectedPrUrl, false)).toEqual({ kind: 'noop' })

    // User clicks a link inside the GitHub pane to navigate elsewhere
    expect(controller.onDidNavigate('https://github.com/antfu/inbox/commits/main')).toBe(false)
    expect(controller.isActive()).toBe(false)

    // Now clicking the notification again reloads it cleanly
    expect(controller.beginOpenUrl(issueUrl, 'https://github.com/antfu/inbox/commits/main', false)).toEqual({
      kind: 'load',
      url: issueUrl,
      generation: 2,
    })
  })

  it('handles SAML SSO redirects without getting stuck', () => {
    const controller = new BrowserTransitionController()
    const ssoUrl = 'https://github.com/orgs/acme/sso?return_to=https%3A%2F%2Fgithub.com%2Facme%2Fapp%2Fpull%2F9'

    controller.beginOpenUrl(URL_B, URL_A, false)
    controller.onDidStartNavigation(URL_B, false, true)
    expect(controller.onDidNavigate(ssoUrl)).toBe(true)
    expect(controller.completeTransition(controller.canRevealOnDomReady()!)).toBe(true)
    expect(controller.isActive()).toBe(false)
  })

  it('captures main-frame failures, ignores subframe failures and chrome-error follow-ups, and recovers on retry', () => {
    const controller = new BrowserTransitionController()

    controller.beginOpenUrl(URL_B, URL_A, false)
    controller.onDidStartNavigation(URL_B, false, true)

    // Subframe error ignored
    expect(controller.onDidFailLoad(-105, 'ERR_NAME_NOT_RESOLVED', 'https://ads.example.com', false)).toBe(false)
    expect(controller.isActive()).toBe(true)

    // Main-frame failure records loadError and exits transitioning
    expect(controller.onDidFailLoad(-106, 'ERR_INTERNET_DISCONNECTED', URL_B, true)).toBe(true)
    expect(controller.isActive()).toBe(false)
    expect(controller.getLoadError()).toEqual({
      url: URL_B,
      code: -106,
      description: 'ERR_INTERNET_DISCONNECTED',
    })

    // Chromium navigating to chrome-error:// after did-fail-load must NOT clear loadError
    expect(controller.onDidNavigate('chrome-error://chromewebdata/')).toBe(false)
    expect(controller.getLoadError()?.code).toBe(-106)

    // Retrying the failed URL clears loadError and starts a new transition
    const retry = controller.beginOpenUrl(URL_B, 'chrome-error://chromewebdata/', false)
    expect(retry).toEqual({ kind: 'load', url: URL_B, generation: 2 })
    expect(controller.getLoadError()).toBeNull()
    expect(controller.isActive()).toBe(true)
  })

  it('recovers cleanly via fallback paths when dom-ready is skipped or will-navigate aborts the load', () => {
    const controller = new BrowserTransitionController()

    // Fallback 1: loadURL resolves before dom-ready fires
    const load1 = controller.beginOpenUrl(URL_B, URL_A, false)
    expect(load1).toEqual({ kind: 'load', url: URL_B, generation: 1 })
    expect(controller.completeTransition(1)).toBe(true)
    expect(controller.isActive()).toBe(false)

    // Fallback 2: active transition completes via in-page navigation
    controller.beginOpenUrl(`${URL_B}#comment-1`, URL_A, false)
    expect(controller.onDidNavigateInPage(`${URL_B}#comment-1`, true)).toBe(true)
    expect(controller.isActive()).toBe(false)

    // Fallback 3: committed transition completes via did-stop-loading if dom-ready never fired
    controller.beginOpenUrl(URL_C, URL_B, false)
    controller.onDidStartNavigation(URL_C, false, true)
    controller.onDidNavigate(URL_C)
    expect(controller.onDidStopLoading()).toEqual({
      shouldClearLoading: true,
      transitionCompleted: true,
    })
    expect(controller.isActive()).toBe(false)

    // Fallback 4: non-superseded ERR_ABORTED when nothing else is loading (e.g. will-navigate blocked external redirect)
    const load4 = controller.beginOpenUrl(URL_A, URL_C, false)
    expect(load4).toEqual({ kind: 'load', url: URL_A, generation: 4 })
    expect(controller.onLoadUrlRejected(4, { errno: ERR_ABORTED, code: 'ERR_ABORTED' }, true)).toBe(false)
    expect(controller.isActive()).toBe(true)
    expect(controller.onLoadUrlRejected(4, { errno: ERR_ABORTED, code: 'ERR_ABORTED' }, false)).toBe(true)
    expect(controller.isActive()).toBe(false)
    expect(controller.getLoadError()).toBeNull()
  })

  it('resets active transitions, load errors, and remembered URLs when closing a page and re-opening the same URL', () => {
    const controller = new BrowserTransitionController()

    // Complete a transition to URL_A so lastCompletedRequestedUrl is populated
    const load1 = controller.beginOpenUrl(URL_A, '', false)
    expect(load1).toEqual({ kind: 'load', url: URL_A, generation: 1 })
    controller.onDidStartNavigation(URL_A, false, true)
    expect(controller.onDidNavigate(URL_A)).toBe(true)
    expect(controller.completeTransition(1)).toBe(true)

    // Start loading URL_B, then close the page mid-flight
    const load2 = controller.beginOpenUrl(URL_B, URL_A, false)
    expect(load2).toEqual({ kind: 'load', url: URL_B, generation: 2 })
    controller.onDidStartNavigation(URL_B, false, true)
    expect(controller.onDidNavigate(URL_B)).toBe(true)

    controller.reset()
    expect(controller.isActive()).toBe(false)
    expect(controller.isStarted()).toBe(false)
    expect(controller.isCommitted()).toBe(false)
    expect(controller.getTargetUrl()).toBeNull()
    expect(controller.getLoadError()).toBeNull()
    expect(controller.canRevealOnDomReady()).toBeNull()
    expect(controller.completeTransition(2)).toBe(false)
    expect(controller.onLoadUrlRejected(2, { errno: -106, code: 'ERR_INTERNET_DISCONNECTED' }, false)).toBe(false)

    // Re-opening URL_A after closing initiates a fresh load cleanly
    const reopen = controller.beginOpenUrl(URL_A, 'about:blank', false)
    expect(reopen).toEqual({ kind: 'load', url: URL_A, generation: 4 })
    expect(controller.isActive()).toBe(true)

    // Also clears loadError on reset
    controller.onDidStartNavigation(URL_A, false, true)
    expect(controller.onDidFailLoad(-106, 'ERR_INTERNET_DISCONNECTED', URL_A, true)).toBe(true)
    expect(controller.getLoadError()?.code).toBe(-106)
    controller.reset()
    expect(controller.getLoadError()).toBeNull()
  })
})
