import type { BrowserPaneState, NotificationItem, SubjectKind } from './types'
import { extractWorkflowRunRef } from './url'

export const ITEM_VIEW_DWELL_MS = 800
export const ITEM_LOADED_DWELL_MS = 300

const GITHUB_ROOT_AUTH_SEGMENTS = new Set(['login', 'session', 'sessions', 'saml'])
const GITHUB_SCOPED_AUTH_ROOTS = new Set(['orgs', 'enterprises', 'businesses'])
const GITHUB_SCOPED_AUTH_SEGMENTS = new Set(['sso', 'saml'])

const SUBJECT_KIND_PATH_SEGMENT: Partial<Record<SubjectKind, string>> = {
  pull_request: 'pull',
  issue: 'issues',
  discussion: 'discussions',
}

export type TrackedNotificationItem = Pick<
  NotificationItem,
  'id' | 'repoOwner' | 'repoName' | 'subjectKind' | 'subjectNumber' | 'subjectUrl'
> & Partial<Pick<NotificationItem, 'reason' | 'apiSubjectUrl'>>

export type BrowserNavigationSnapshot = Pick<
  BrowserPaneState,
  'url' | 'transitioning' | 'loadError'
>

interface ActiveViewSession {
  item: TrackedNotificationItem
  openedAt: number
  hasLanded: boolean
  sawTransition: boolean
  pageLoaded: boolean
  landedUrl: string | null
  leftPage: boolean
}

export function isEnrichableSubject(
  item: Pick<NotificationItem, 'subjectKind' | 'subjectNumber'>
    & Partial<Pick<NotificationItem, 'reason' | 'subjectUrl' | 'apiSubjectUrl'>>,
): boolean {
  if (item.reason === 'approval_requested' && extractWorkflowRunRef(item) !== null)
    return true
  if (!item.subjectNumber || item.subjectNumber <= 0)
    return false
  return item.subjectKind === 'issue'
    || item.subjectKind === 'pull_request'
    || item.subjectKind === 'discussion'
}

function parseHttpUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
      return null
    return parsed
  }
  catch {
    return null
  }
}

function splitPathSegments(pathname: string): string[] {
  return pathname
    .split('/')
    .filter(Boolean)
    .map(segment => segment.toLowerCase())
}

function isAuthOrNonHttpUrl(rawUrl: string): boolean {
  const parsed = parseHttpUrl(rawUrl)
  if (!parsed)
    return true

  const host = parsed.hostname.toLowerCase()
  if (host !== 'github.com' && !host.endsWith('.github.com'))
    return false

  const segments = splitPathSegments(parsed.pathname)
  if (segments.length === 0)
    return false

  if (GITHUB_ROOT_AUTH_SEGMENTS.has(segments[0]))
    return true

  return GITHUB_SCOPED_AUTH_ROOTS.has(segments[0])
    && segments.length >= 3
    && GITHUB_SCOPED_AUTH_SEGMENTS.has(segments[2])
}

function matchesUrlPathPrefix(candidate: URL, baseUrl: string): boolean {
  const base = parseHttpUrl(baseUrl)
  if (!base || candidate.hostname.toLowerCase() !== base.hostname.toLowerCase())
    return false

  const candidateSegments = splitPathSegments(candidate.pathname)
  const baseSegments = splitPathSegments(base.pathname)
  if (baseSegments.length === 0 || candidateSegments.length < baseSegments.length)
    return false

  return baseSegments.every((segment, index) => candidateSegments[index] === segment)
}

export function isUrlForNotificationItem(
  rawUrl: string,
  item: Pick<NotificationItem, 'repoOwner' | 'repoName' | 'subjectKind' | 'subjectNumber' | 'subjectUrl'>,
): boolean {
  const parsed = parseHttpUrl(rawUrl)
  if (!parsed)
    return false

  const kindSegment = SUBJECT_KIND_PATH_SEGMENT[item.subjectKind]
  if (kindSegment && item.subjectNumber && parsed.hostname.toLowerCase() === 'github.com') {
    const segments = splitPathSegments(parsed.pathname)
    if (
      segments.length >= 4
      && segments[0] === item.repoOwner.toLowerCase()
      && segments[1] === item.repoName.toLowerCase()
      && segments[2] === kindSegment
      && segments[3] === String(item.subjectNumber)
    ) {
      return true
    }
  }

  return matchesUrlPathPrefix(parsed, item.subjectUrl)
}

function isUrlMatchingSession(rawUrl: string, session: ActiveViewSession): boolean {
  if (isUrlForNotificationItem(rawUrl, session.item))
    return true
  if (!session.landedUrl)
    return false
  const parsed = parseHttpUrl(rawUrl)
  return parsed !== null && matchesUrlPathPrefix(parsed, session.landedUrl)
}

export class LeaveRefetchTracker {
  private session: ActiveViewSession | null = null

  constructor(
    private readonly dwellMs = ITEM_VIEW_DWELL_MS,
    private readonly loadedDwellMs = ITEM_LOADED_DWELL_MS,
  ) {}

  selectItem(
    item: TrackedNotificationItem,
    browserState: BrowserNavigationSnapshot,
    now = Date.now(),
  ): string | null {
    if (this.session && this.session.item.id === item.id) {
      if (this.session.leftPage)
        this.startSession(item, browserState, now)
      return null
    }

    const idToRefresh = this.consumeLeave(now)
    this.startSession(item, browserState, now)
    return idToRefresh
  }

  leaveCurrent(now = Date.now()): string | null {
    return this.consumeLeave(now)
  }

  cancelItem(id: string): void {
    if (this.session?.item.id === id)
      this.session = null
  }

  cancelItems(ids: Iterable<string>): void {
    if (!this.session)
      return
    const currentId = this.session.item.id
    for (const id of ids) {
      if (id === currentId) {
        this.session = null
        return
      }
    }
  }

  onBrowserState(state: BrowserNavigationSnapshot, now = Date.now()): string | null {
    const session = this.session
    if (!session)
      return null

    if (state.transitioning) {
      session.sawTransition = true
      return null
    }

    if (!state.url || state.loadError !== null || isAuthOrNonHttpUrl(state.url))
      return null

    if (!session.hasLanded) {
      if (isUrlForNotificationItem(state.url, session.item) || session.sawTransition) {
        session.hasLanded = true
        session.pageLoaded = true
        session.landedUrl = state.url
        session.leftPage = false
      }
      return null
    }

    if (isUrlMatchingSession(state.url, session)) {
      if (session.leftPage) {
        session.leftPage = false
        session.openedAt = now
      }
      session.pageLoaded = true
      return null
    }

    if (session.leftPage)
      return null

    session.leftPage = true
    return session.item.id
  }

  private startSession(
    item: TrackedNotificationItem,
    browserState: BrowserNavigationSnapshot,
    now: number,
  ): void {
    if (!isEnrichableSubject(item)) {
      this.session = null
      return
    }

    const alreadyOnItem = !browserState.transitioning
      && browserState.loadError === null
      && isUrlForNotificationItem(browserState.url, item)

    this.session = {
      item,
      openedAt: now,
      hasLanded: alreadyOnItem,
      sawTransition: false,
      pageLoaded: alreadyOnItem,
      landedUrl: alreadyOnItem ? browserState.url : null,
      leftPage: false,
    }
  }

  private consumeLeave(now: number): string | null {
    const current = this.session
    this.session = null
    if (!current || current.leftPage)
      return null

    const elapsed = now - current.openedAt
    const viewed = elapsed >= this.dwellMs
      || (current.pageLoaded && elapsed >= this.loadedDwellMs)
    return viewed
      ? current.item.id
      : null
  }
}
