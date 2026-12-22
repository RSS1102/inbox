import type { AppSettings, NotificationItem, RuleMatch } from './types'

interface ParsedSemver {
  major: number
  minor: number
  patch: number
  prerelease: Array<string | number>
  displayVersion: string
}

export interface ParsedReleaseTag extends ParsedSemver {
  packageScope: string
}

interface ReleaseGroupEntry {
  item: NotificationItem
  parsed: ParsedReleaseTag
}

const SEMVER_RE = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9a-z-]+(?:\.[0-9a-z-]+)*))?(?:\+[0-9a-z-]+(?:\.[0-9a-z-]+)*)?$/i
const RELEASE_PREFIX_RE = /^release(?::\s*|\s+)/i
const PACKAGE_SCOPE_RE = /^@?[a-z0-9](?:[\w./-]*[a-z0-9])?$/i
const NUMERIC_ID_RE = /^\d+$/
const RELEASE_TAG_PATH_RE = /^\/[^/]+\/[^/]+\/releases\/tag\/(.+)$/
const TITLE_SUFFIX_RE = /: | [-\u2013\u2014|] /

function parseSemver(raw: string): ParsedSemver | null {
  const match = SEMVER_RE.exec(raw)
  if (!match)
    return null

  const prerelease = match[4]
    ? match[4].split('.').map(part => (NUMERIC_ID_RE.test(part)
        ? Number(part)
        : part))
    : []

  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease,
    displayVersion: raw,
  }
}

function stripTitleSuffix(raw: string): string {
  const parenIndex = raw.lastIndexOf(' (')
  const withoutParen = parenIndex > 0 && raw.endsWith(')')
    ? raw.slice(0, parenIndex)
    : raw

  const suffixMatch = TITLE_SUFFIX_RE.exec(withoutParen)
  return (suffixMatch && suffixMatch.index > 0
    ? withoutParen.slice(0, suffixMatch.index)
    : withoutParen).trim()
}

function tryScopedSplit(candidate: string, sepIndex: number): ParsedReleaseTag | null {
  if (sepIndex <= 0 || sepIndex >= candidate.length - 1)
    return null

  const scope = candidate.slice(0, sepIndex)
  if (!PACKAGE_SCOPE_RE.test(scope))
    return null

  const versionPart = candidate.slice(sepIndex + 1).trimStart()
  const semver = parseSemver(versionPart)
  if (!semver)
    return null

  return {
    packageScope: scope.toLowerCase(),
    ...semver,
  }
}

function parseScopedCandidate(candidate: string): ParsedReleaseTag | null {
  for (const sepIndex of [
    candidate.lastIndexOf('@'),
    candidate.lastIndexOf('/'),
    candidate.indexOf(' '),
  ]) {
    const match = tryScopedSplit(candidate, sepIndex)
    if (match)
      return match
  }

  for (let i = 1; i < candidate.length - 1; i++) {
    const ch = candidate[i]
    if (ch !== '-' && ch !== '_')
      continue
    const match = tryScopedSplit(candidate, i)
    if (match)
      return match
  }

  return null
}

export function parseReleaseTag(raw: string, allowTitleSuffix = false): ParsedReleaseTag | null {
  const trimmed = raw.trim()
  if (!trimmed)
    return null

  if (RELEASE_PREFIX_RE.test(trimmed)) {
    const withoutPrefix = trimmed.replace(RELEASE_PREFIX_RE, '').trim()
    const normalized = allowTitleSuffix
      ? stripTitleSuffix(withoutPrefix)
      : withoutPrefix
    const semver = parseSemver(normalized)
    return semver
      ? { packageScope: '', ...semver }
      : null
  }

  const candidate = allowTitleSuffix
    ? stripTitleSuffix(trimmed)
    : trimmed
  const bare = parseSemver(candidate)
  if (bare)
    return { packageScope: '', ...bare }

  return parseScopedCandidate(candidate)
}

function extractTagFromReleaseUrl(subjectUrl: string): string | null {
  try {
    const { pathname } = new URL(subjectUrl)
    const match = RELEASE_TAG_PATH_RE.exec(pathname)
    if (!match)
      return null
    const rawTag = match[1].replace(/\/+$/, '')
    if (!rawTag)
      return null
    try {
      return decodeURIComponent(rawTag)
    }
    catch {
      return rawTag
    }
  }
  catch {
    return null
  }
}

function extractReleaseTag(item: Pick<NotificationItem, 'subjectKind' | 'subjectUrl' | 'title'>): ParsedReleaseTag | null {
  if (item.subjectKind !== 'release')
    return null

  const urlTag = extractTagFromReleaseUrl(item.subjectUrl)
  if (urlTag) {
    const parsedFromUrl = parseReleaseTag(urlTag, false)
    if (parsedFromUrl)
      return parsedFromUrl
  }

  return parseReleaseTag(item.title, true)
}

function comparePrereleaseIdentifiers(a: string | number, b: string | number): number {
  if (a === b)
    return 0
  if (typeof a === 'number' && typeof b === 'number')
    return a - b
  if (typeof a === 'number')
    return -1
  if (typeof b === 'number')
    return 1
  return a < b
    ? -1
    : 1
}

export function compareSemver(a: ParsedReleaseTag, b: ParsedReleaseTag): number {
  if (a.major !== b.major)
    return a.major - b.major
  if (a.minor !== b.minor)
    return a.minor - b.minor
  if (a.patch !== b.patch)
    return a.patch - b.patch

  const aPre = a.prerelease
  const bPre = b.prerelease
  if (aPre.length === 0 && bPre.length === 0)
    return 0
  if (aPre.length === 0)
    return 1
  if (bPre.length === 0)
    return -1

  const len = Math.min(aPre.length, bPre.length)
  for (let i = 0; i < len; i++) {
    const diff = comparePrereleaseIdentifiers(aPre[i], bPre[i])
    if (diff !== 0)
      return diff
  }
  return aPre.length - bPre.length
}

function groupReleases(items: Iterable<NotificationItem>): Map<string, ReleaseGroupEntry[]> {
  const groups = new Map<string, ReleaseGroupEntry[]>()
  for (const item of items) {
    const parsed = extractReleaseTag(item)
    if (!parsed)
      continue
    const groupKey = `${item.repoFullName.toLowerCase()}\0${parsed.packageScope}`
    const list = groups.get(groupKey)
    if (list) {
      list.push({ item, parsed })
    }
    else {
      groups.set(groupKey, [
        { item, parsed },
      ])
    }
  }
  return groups
}

function findGroupSuperseders(entries: ReleaseGroupEntry[]): {
  latestOverall: ParsedReleaseTag
  latestStable: ParsedReleaseTag | null
} {
  let latestOverall = entries[0].parsed
  let latestStable: ParsedReleaseTag | null = latestOverall.prerelease.length === 0
    ? latestOverall
    : null

  for (let i = 1; i < entries.length; i++) {
    const { parsed } = entries[i]
    if (compareSemver(parsed, latestOverall) > 0)
      latestOverall = parsed
    if (parsed.prerelease.length === 0 && (!latestStable || compareSemver(parsed, latestStable) > 0))
      latestStable = parsed
  }

  return { latestOverall, latestStable }
}

function collectGroupSupersededMatches(
  entries: ReleaseGroupEntry[],
  matches: Map<string, RuleMatch>,
): void {
  if (entries.length < 2)
    return

  const { latestOverall, latestStable } = findGroupSuperseders(entries)
  for (const { item, parsed } of entries) {
    if (item.pinned)
      continue
    const superseder = parsed.prerelease.length === 0
      ? latestStable
      : latestOverall
    if (superseder && compareSemver(superseder, parsed) > 0) {
      matches.set(item.id, {
        ruleId: 'preset:older-releases',
        ruleName: `Superseded by ${superseder.displayVersion}`,
        action: 'markDone',
      })
    }
  }
}

export function evaluateSupersededReleases(
  items: Iterable<NotificationItem>,
  settings: AppSettings,
): Map<string, RuleMatch> {
  const matches = new Map<string, RuleMatch>()
  if (!settings.autoDismissEnabled || !settings.presets.olderReleases)
    return matches

  for (const entries of groupReleases(items).values())
    collectGroupSupersededMatches(entries, matches)

  return matches
}
