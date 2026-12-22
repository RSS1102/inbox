// @env node
import type { HandlerDetails, LoadURLOptions } from 'electron'
import { isGitHubUrl } from '../shared/url'

export const GITHUB_PARTITION = 'persist:github'

export type WindowOpenInput = Pick<
  HandlerDetails,
  'url' | 'disposition' | 'referrer' | 'postBody'
>

type NavigationDecision = 'allow' | 'open-external' | 'ignore'

export interface NavigationResult {
  decision: NavigationDecision
  nextAuthFlowActive: boolean
}

type WindowOpenDecision
  = | { action: 'load-in-pane', url: string, options?: LoadURLOptions }
    | { action: 'allow-popup' }
    | { action: 'open-external', url: string }
    | { action: 'deny' }

export interface WindowOpenResult {
  decision: WindowOpenDecision
  nextAuthFlowActive: boolean
}

const GITHUB_ROOT_AUTH_SEGMENTS = new Set(['login', 'session', 'sessions', 'saml'])
const GITHUB_SCOPED_AUTH_ROOTS = new Set(['orgs', 'enterprises', 'businesses'])
const GITHUB_SCOPED_AUTH_SEGMENTS = new Set(['sso', 'saml'])

function isHttpUrl(rawUrl: string): boolean {
  try {
    const { protocol } = new URL(rawUrl)
    return protocol === 'https:' || protocol === 'http:'
  }
  catch {
    return false
  }
}

function hasSamlQueryParam(rawUrl: string): boolean {
  try {
    const { searchParams } = new URL(rawUrl)
    return searchParams.has('SAMLRequest') || searchParams.has('SAMLResponse')
  }
  catch {
    return false
  }
}

function isBlankPopupUrl(rawUrl: string): boolean {
  return rawUrl === '' || rawUrl === 'about:blank'
}

export function isAllowedPopupUrl(rawUrl: string): boolean {
  return isBlankPopupUrl(rawUrl) || isHttpUrl(rawUrl)
}

export function isGitHubAuthUrl(rawUrl: string): boolean {
  if (!isGitHubUrl(rawUrl))
    return false

  try {
    const { pathname } = new URL(rawUrl)
    const segments = pathname
      .split('/')
      .filter(Boolean)
      .map(segment => segment.toLowerCase())

    if (segments.length === 0)
      return false

    if (GITHUB_ROOT_AUTH_SEGMENTS.has(segments[0]))
      return true

    return GITHUB_SCOPED_AUTH_ROOTS.has(segments[0])
      && segments.length >= 3
      && GITHUB_SCOPED_AUTH_SEGMENTS.has(segments[2])
  }
  catch {
    return false
  }
}

function isAuthContext(currentUrl: string, authFlowActive: boolean): boolean {
  if (authFlowActive)
    return true
  if (!currentUrl)
    return false
  return isGitHubAuthUrl(currentUrl) || (isHttpUrl(currentUrl) && !isGitHubUrl(currentUrl))
}

function buildLoadUrlOptions(
  details: Pick<WindowOpenInput, 'referrer' | 'postBody'>,
): LoadURLOptions | undefined {
  const options: LoadURLOptions = {}

  if (details.referrer?.url)
    options.httpReferrer = details.referrer

  if (details.postBody) {
    options.postData = details.postBody.data
    const contentType = details.postBody.boundary
      ? `${details.postBody.contentType}; boundary=${details.postBody.boundary}`
      : details.postBody.contentType
    if (contentType)
      options.extraHeaders = `Content-Type: ${contentType}`
  }

  return Object.keys(options).length > 0
    ? options
    : undefined
}

/**
 * Strip the Electron and application name tokens from the default Chromium UA
 * so strict SAML/OIDC identity providers (e.g. Google Workspace, Entra ID)
 * treat the embedded pane as a standard Chromium browser.
 */
export function sanitizeBrowserUserAgent(userAgent: string): string {
  const withoutElectron = userAgent.replace(/ Electron\/\S+/g, '')
  const geckoMarker = '(KHTML, like Gecko) '
  const chromeMarker = ' Chrome/'
  const geckoIdx = withoutElectron.indexOf(geckoMarker)
  if (geckoIdx === -1)
    return withoutElectron.trim()

  const afterGecko = geckoIdx + geckoMarker.length
  const chromeIdx = withoutElectron.indexOf(chromeMarker, afterGecko)
  if (chromeIdx === -1)
    return withoutElectron.trim()

  return `${withoutElectron.slice(0, afterGecko - 1)}${withoutElectron.slice(chromeIdx)}`.trim()
}

export function decideNavigation(
  targetUrl: string,
  currentUrl: string,
  authFlowActive: boolean,
): NavigationResult {
  if (isGitHubUrl(targetUrl)) {
    return {
      decision: 'allow',
      nextAuthFlowActive: authFlowActive || isGitHubAuthUrl(targetUrl),
    }
  }

  if (!isHttpUrl(targetUrl)) {
    return {
      decision: 'ignore',
      nextAuthFlowActive: authFlowActive,
    }
  }

  if (isAuthContext(currentUrl, authFlowActive) || hasSamlQueryParam(targetUrl)) {
    return {
      decision: 'allow',
      nextAuthFlowActive: true,
    }
  }

  return {
    decision: 'open-external',
    nextAuthFlowActive: false,
  }
}

export function resolveAuthFlowOnRedirect(
  targetUrl: string,
  currentUrl: string,
  authFlowActive: boolean,
): boolean {
  if (isGitHubAuthUrl(targetUrl))
    return true

  if (
    isHttpUrl(targetUrl)
    && !isGitHubUrl(targetUrl)
    && (isAuthContext(currentUrl, authFlowActive) || isGitHubUrl(currentUrl) || hasSamlQueryParam(targetUrl))
  ) {
    return true
  }

  return authFlowActive
}

export function resolveAuthFlowAfterCommit(committedUrl: string): boolean {
  if (!committedUrl)
    return false
  if (isGitHubUrl(committedUrl))
    return isGitHubAuthUrl(committedUrl)
  return isHttpUrl(committedUrl)
}

export function decideWindowOpen(
  details: WindowOpenInput,
  currentUrl: string,
  authFlowActive: boolean,
): WindowOpenResult {
  const { url, disposition } = details
  const inAuth = isAuthContext(currentUrl, authFlowActive)

  if (isGitHubUrl(url)) {
    const nextAuth = authFlowActive || isGitHubAuthUrl(url)
    if (inAuth && disposition === 'new-window' && !details.postBody) {
      return {
        decision: { action: 'allow-popup' },
        nextAuthFlowActive: nextAuth,
      }
    }
    return {
      decision: {
        action: 'load-in-pane',
        url,
        options: buildLoadUrlOptions(details),
      },
      nextAuthFlowActive: nextAuth,
    }
  }

  if (inAuth || hasSamlQueryParam(url)) {
    if (isAllowedPopupUrl(url)) {
      return {
        decision: { action: 'allow-popup' },
        nextAuthFlowActive: true,
      }
    }
    return {
      decision: { action: 'deny' },
      nextAuthFlowActive: true,
    }
  }

  if (isHttpUrl(url)) {
    return {
      decision: { action: 'open-external', url },
      nextAuthFlowActive: false,
    }
  }

  return {
    decision: { action: 'deny' },
    nextAuthFlowActive: false,
  }
}
