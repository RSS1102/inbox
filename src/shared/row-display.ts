import type {
  EnrichmentOptionalField,
  EnrichThreadsOptions,
  RowDisplayField,
  RowDisplaySettings,
  SubjectKind,
  ThreadEnrichment,
} from './types'

interface RowDisplayOptionDescriptor {
  key: RowDisplayField
  label: string
  description: string
  icon: string
}

export const DEFAULT_ROW_DISPLAY_SETTINGS: RowDisplaySettings = {
  author: false,
  authorAssociation: false,
  labels: false,
  reactions: false,
  ciStatus: false,
  reviewStatus: false,
  diffStats: false,
  comments: false,
}

export const ROW_DISPLAY_OPTIONS: readonly RowDisplayOptionDescriptor[] = [
  {
    key: 'author',
    label: 'Author',
    description: 'Avatar & @name',
    icon: 'i-lucide-user',
  },
  {
    key: 'authorAssociation',
    label: 'Author role',
    description: 'Owner, Member, Contributor…',
    icon: 'i-lucide-badge-check',
  },
  {
    key: 'labels',
    label: 'Labels',
    description: 'GitHub issue & PR labels',
    icon: 'i-lucide-tag',
  },
  {
    key: 'reactions',
    label: 'Reactions',
    description: 'Notable emoji reactions',
    icon: 'i-lucide-smile',
  },
  {
    key: 'ciStatus',
    label: 'CI status',
    description: 'PR check status',
    icon: 'i-lucide-circle-check-big',
  },
  {
    key: 'reviewStatus',
    label: 'Approval status',
    description: 'Approved, Changes requested…',
    icon: 'i-lucide-git-pull-request',
  },
  {
    key: 'diffStats',
    label: 'Diff stats',
    description: 'PR +additions / -deletions',
    icon: 'i-lucide-file-diff',
  },
  {
    key: 'comments',
    label: 'Comments',
    description: 'Comment count',
    icon: 'i-lucide-message-square',
  },
] as const

const ROW_DISPLAY_KEYS = Object.keys(DEFAULT_ROW_DISPLAY_SETTINGS) as RowDisplayField[]

export function mergeRowDisplaySettings(
  partial?: Partial<RowDisplaySettings>,
  legacyShowReactions?: boolean,
): RowDisplaySettings {
  const resolved: RowDisplaySettings = {
    ...DEFAULT_ROW_DISPLAY_SETTINGS,
  }

  if (typeof legacyShowReactions === 'boolean')
    resolved.reactions = legacyShowReactions

  if (partial) {
    for (const key of ROW_DISPLAY_KEYS) {
      if (typeof partial[key] === 'boolean')
        resolved[key] = partial[key]
    }
  }

  return resolved
}

export function countEnabledRowDisplayFields(rowDisplay: RowDisplaySettings): number {
  let count = 0
  for (const key of ROW_DISPLAY_KEYS) {
    if (rowDisplay[key])
      count++
  }
  return count
}

export function getRowDisplaySignature(rowDisplay: RowDisplaySettings): string {
  let mask = 0
  for (let i = 0; i < ROW_DISPLAY_KEYS.length; i++) {
    if (rowDisplay[ROW_DISPLAY_KEYS[i]])
      mask |= 1 << i
  }
  return String(mask)
}

export function rowDisplayToEnrichOptions(rowDisplay: RowDisplaySettings): EnrichThreadsOptions {
  return {
    includeAuthorAvatar: rowDisplay.author,
    includeAuthorAssociation: rowDisplay.authorAssociation,
    includeLabels: rowDisplay.labels,
    includeReactions: rowDisplay.reactions,
    includeCiStatus: rowDisplay.ciStatus,
    includeReviewDecision: rowDisplay.reviewStatus,
    includeDiffStats: rowDisplay.diffStats,
    includeComments: rowDisplay.comments,
  }
}

export function getRequiredEnrichmentFields(
  subjectKind: SubjectKind,
  options?: EnrichThreadsOptions,
): EnrichmentOptionalField[] {
  if (!options)
    return []
  if (subjectKind !== 'issue' && subjectKind !== 'pull_request' && subjectKind !== 'discussion')
    return []

  const fields: EnrichmentOptionalField[] = []
  if (options.includeAuthorAvatar)
    fields.push('authorAvatar')
  if (options.includeAuthorAssociation)
    fields.push('authorAssociation')
  if (options.includeLabels)
    fields.push('labels')
  if (options.includeReactions)
    fields.push('reactions')
  if (options.includeComments)
    fields.push('comments')

  if (subjectKind === 'pull_request') {
    if (options.includeCiStatus)
      fields.push('ciStatus')
    if (options.includeReviewDecision)
      fields.push('reviewDecision')
    if (options.includeDiffStats)
      fields.push('diffStats')
  }

  return fields
}

function hasLegacyFieldValue(
  enrichment: ThreadEnrichment,
  field: EnrichmentOptionalField,
): boolean {
  switch (field) {
    case 'authorAvatar':
      return Boolean(enrichment.author?.avatarUrl)
    case 'authorAssociation':
      return enrichment.authorAssociation !== undefined
    case 'labels':
      return enrichment.labels !== undefined
    case 'reactions':
      return enrichment.reactions !== undefined
    case 'ciStatus':
      return enrichment.ciStatus !== undefined
    case 'reviewDecision':
      return enrichment.reviewDecision !== undefined
    case 'diffStats':
      return enrichment.additions !== undefined && enrichment.deletions !== undefined
    case 'comments':
      return enrichment.commentCount !== undefined
  }
}

export function hasRequiredEnrichmentFields(
  enrichment: ThreadEnrichment | null | undefined,
  subjectKind: SubjectKind,
  options?: EnrichThreadsOptions,
): boolean {
  const required = getRequiredEnrichmentFields(subjectKind, options)
  if (required.length === 0)
    return true
  if (!enrichment)
    return false

  const fetched = enrichment.fetchedOptionalFields
  for (const field of required) {
    if (fetched?.includes(field) || hasLegacyFieldValue(enrichment, field))
      continue
    return false
  }
  return true
}

function mergeAuthorInfo(
  previous: ThreadEnrichment['author'],
  fresh: ThreadEnrichment['author'],
  freshFetched: ReadonlySet<EnrichmentOptionalField>,
): ThreadEnrichment['author'] {
  if (!fresh)
    return fresh
  if (freshFetched.has('authorAvatar') || fresh.avatarUrl || !previous?.avatarUrl)
    return fresh
  if (previous.login !== fresh.login)
    return fresh
  return { ...fresh, avatarUrl: previous.avatarUrl }
}

export function mergeThreadEnrichment(
  previous: ThreadEnrichment | null | undefined,
  fresh: ThreadEnrichment,
): ThreadEnrichment {
  if (!previous)
    return fresh

  const sameVersion = previous.updatedAt === fresh.updatedAt
    || (previous.state === 'merged' && fresh.state === 'merged')
  if (!sameVersion)
    return fresh

  const freshFetched = new Set(fresh.fetchedOptionalFields ?? [])
  const mergedFields = new Set<EnrichmentOptionalField>([
    ...(previous.fetchedOptionalFields ?? []),
    ...freshFetched,
  ])

  const merged: ThreadEnrichment = {
    ...fresh,
    author: mergeAuthorInfo(previous.author, fresh.author, freshFetched),
    authorAssociation: freshFetched.has('authorAssociation')
      ? fresh.authorAssociation
      : (fresh.authorAssociation ?? previous.authorAssociation),
    labels: freshFetched.has('labels')
      ? fresh.labels
      : (fresh.labels ?? previous.labels),
    reactions: freshFetched.has('reactions')
      ? fresh.reactions
      : (fresh.reactions ?? previous.reactions),
    ciStatus: freshFetched.has('ciStatus')
      ? fresh.ciStatus
      : (fresh.ciStatus ?? previous.ciStatus),
    reviewDecision: freshFetched.has('reviewDecision')
      ? fresh.reviewDecision
      : (fresh.reviewDecision ?? previous.reviewDecision),
    additions: freshFetched.has('diffStats')
      ? fresh.additions
      : (fresh.additions ?? previous.additions),
    deletions: freshFetched.has('diffStats')
      ? fresh.deletions
      : (fresh.deletions ?? previous.deletions),
    commentCount: freshFetched.has('comments')
      ? fresh.commentCount
      : (fresh.commentCount ?? previous.commentCount),
  }

  if (mergedFields.size > 0)
    merged.fetchedOptionalFields = Array.from(mergedFields)
  else
    delete merged.fetchedOptionalFields

  return merged
}
