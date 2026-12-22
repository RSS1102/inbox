import type { SubjectKind } from './types'

export interface SubjectUrlInput {
  repoOwner: string
  repoName: string
  subjectKind: SubjectKind
  subjectNumber?: number
  apiUrl?: string
  commitSha?: string
  releaseTag?: string
}

const API_REPO_PREFIX = 'https://api.github.com/repos/'
const GITHUB_ORIGIN = 'https://github.com'
const API_SUBJECT_NUMBER_RE = /^\/repos\/[^/]+\/[^/]+\/(?:issues|pulls|discussions)\/(\d+)(?:\/|$)/
const WEB_SUBJECT_NUMBER_RE = /^\/[^/]+\/[^/]+\/(?:issues|pull|discussions)\/(\d+)(?:\/|$)/
const API_WORKFLOW_RUN_RE = /^\/repos\/([^/]+)\/([^/]+)\/actions\/runs\/(\d+)(?:\/|$)/
const WEB_WORKFLOW_RUN_RE = /^\/([^/]+)\/([^/]+)\/actions\/runs\/(\d+)(?:\/|$)/

interface WorkflowRunRef {
  owner: string
  repo: string
  runId: string
}

export function extractWorkflowRunRef(input: {
  subjectUrl?: string
  apiSubjectUrl?: string
}): WorkflowRunRef | null {
  for (const rawUrl of [input.apiSubjectUrl, input.subjectUrl]) {
    if (!rawUrl)
      continue
    try {
      const { hostname, pathname } = new URL(rawUrl)
      const host = hostname.toLowerCase()
      let match: RegExpExecArray | null = null
      if (host === 'api.github.com')
        match = API_WORKFLOW_RUN_RE.exec(pathname)
      else if (host === 'github.com')
        match = WEB_WORKFLOW_RUN_RE.exec(pathname)
      if (match) {
        return {
          owner: match[1],
          repo: match[2],
          runId: match[3],
        }
      }
    }
    catch {
      // ignore invalid URLs
    }
  }

  return null
}

export function resolveSubjectNumber(input: {
  subjectNumber?: number
  subjectUrl?: string
  apiSubjectUrl?: string
}): number | undefined {
  if (typeof input.subjectNumber === 'number' && Number.isInteger(input.subjectNumber) && input.subjectNumber > 0)
    return input.subjectNumber

  for (const rawUrl of [input.subjectUrl, input.apiSubjectUrl]) {
    if (!rawUrl)
      continue
    try {
      const { pathname } = new URL(rawUrl)
      const match = API_SUBJECT_NUMBER_RE.exec(pathname) ?? WEB_SUBJECT_NUMBER_RE.exec(pathname)
      if (match) {
        const parsed = Number.parseInt(match[1], 10)
        if (parsed > 0)
          return parsed
      }
    }
    catch {
      // ignore invalid URLs
    }
  }

  return undefined
}

export function stripNotificationReferrer(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    parsed.searchParams.delete('notification_referrer_id')
    return parsed.toString()
  }
  catch {
    return rawUrl
  }
}

export function apiUrlToWebUrl(apiUrl: string): string {
  if (!apiUrl.startsWith(API_REPO_PREFIX))
    return stripNotificationReferrer(apiUrl)

  const path = apiUrl.slice(API_REPO_PREFIX.length)
  const webPath = path
    .replace(/^([^/]+\/[^/]+)\/pulls\/(\d+)(?:\/(.*))?$/, (_m, repo: string, num: string, rest?: string) => rest
      ? `${repo}/pull/${num}/${rest}`
      : `${repo}/pull/${num}`)
    .replace(/^([^/]+\/[^/]+)\/commits\/([0-9a-f]+)(?:\/(.*))?$/i, (_m, repo: string, sha: string, rest?: string) => rest
      ? `${repo}/commit/${sha}/${rest}`
      : `${repo}/commit/${sha}`)
    .replace(/^([^/]+\/[^/]+)\/releases\/\d+$/, '$1/releases')

  return stripNotificationReferrer(`${GITHUB_ORIGIN}/${webPath}`)
}

export function resolveNotificationWebUrl(input: SubjectUrlInput): string {
  const repoBase = `${GITHUB_ORIGIN}/${input.repoOwner}/${input.repoName}`

  if (input.subjectKind === 'issue' && input.subjectNumber)
    return `${repoBase}/issues/${input.subjectNumber}`

  if (input.subjectKind === 'pull_request' && input.subjectNumber)
    return `${repoBase}/pull/${input.subjectNumber}`

  if (input.subjectKind === 'discussion') {
    return input.subjectNumber
      ? `${repoBase}/discussions/${input.subjectNumber}`
      : `${repoBase}/discussions`
  }

  if (input.subjectKind === 'commit' && input.commitSha)
    return `${repoBase}/commit/${input.commitSha}`

  if (input.subjectKind === 'release') {
    return input.releaseTag
      ? `${repoBase}/releases/tag/${encodeURIComponent(input.releaseTag)}`
      : `${repoBase}/releases`
  }

  if (input.subjectKind === 'check_suite')
    return `${repoBase}/actions`

  if (input.subjectKind === 'security_alert')
    return `${repoBase}/security`

  if (input.apiUrl)
    return apiUrlToWebUrl(input.apiUrl)

  return repoBase
}

export function isGitHubUrl(rawUrl: string): boolean {
  try {
    const { hostname, protocol } = new URL(rawUrl)
    if (protocol !== 'https:' && protocol !== 'http:')
      return false
    return hostname === 'github.com'
      || hostname.endsWith('.github.com')
      || hostname === 'gist.github.com'
  }
  catch {
    return false
  }
}
