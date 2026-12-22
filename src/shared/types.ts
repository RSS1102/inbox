export type NotificationReason
  = | 'access_requested'
    | 'approval_requested'
    | 'assigned'
    | 'author'
    | 'ci_activity'
    | 'comment'
    | 'followed'
    | 'invitation'
    | 'manual'
    | 'mention'
    | 'merge_blocked'
    | 'review_requested'
    | 'review_submitted'
    | 'security_alert'
    | 'starred'
    | 'state_change'
    | 'subscribed'
    | 'team_mention'
    | 'unknown'

export type SubjectKind
  = | 'issue'
    | 'pull_request'
    | 'discussion'
    | 'commit'
    | 'release'
    | 'security_alert'
    | 'check_suite'
    | 'repo'
    | 'other'

export type EnrichedState = 'open' | 'closed' | 'merged' | 'draft' | 'unknown'

export type ApprovalStatus = 'waiting' | 'resolved'

export type RuleAction = 'markDone' | 'markRead' | 'unsubscribe'

export type ThemeMode = 'system' | 'light' | 'dark'

type GroupingMode = 'flat' | 'repo'

export type FilterTab = 'repos' | 'inbox' | 'unread' | 'participating' | 'mentions' | 'pinned' | 'dismissed'

export type NotificationCategory
  = | 'prs'
    | 'issues'
    | 'discussions'
    | 'releases'
    | 'security'
    | 'ci'
    | 'others'

export type SubjectTypeFilter = 'all' | NotificationCategory

export type CategoryCounts = Record<NotificationCategory, number>

export interface ReactionCounts {
  thumbsUp: number
  thumbsDown: number
  laugh: number
  hooray: number
  confused: number
  heart: number
  rocket: number
  eyes: number
}

export interface ActorInfo {
  login: string
  avatarUrl?: string
  isBot: boolean
}

export interface ThreadEnrichment {
  state: EnrichedState
  author?: ActorInfo
  participants: ActorInfo[]
  reactions?: ReactionCounts
  commentCount?: number
  canonicalUrl?: string
  approvalStatus?: ApprovalStatus
  fetchedAt: number
  updatedAt: string
}

export interface BranchHeadInfo {
  oid: string
  committedDate: string
  pushedDate?: string
  fetchedAt: number
}

export interface RuleMatch {
  ruleId: string
  ruleName: string
  action: RuleAction
}

export interface NotificationItem {
  id: string
  repoOwner: string
  repoName: string
  repoFullName: string
  repoOwnerAvatarUrl?: string
  title: string
  reason: NotificationReason
  unread: boolean
  subjectKind: SubjectKind
  subjectNumber?: number
  subjectUrl: string
  apiSubjectUrl?: string
  latestCommentUrl?: string
  updatedAt: string
  lastReadAt?: string
  pinned: boolean
  enrichment?: ThreadEnrichment
  dryRunMatch?: RuleMatch
}

interface PresetRulesConfig {
  closedOrMerged: boolean
  dependencyBots: boolean
  dependencyBotLogins: string[]
  prCommitPushed: boolean
  ciActivity: boolean
  cancelledCi: boolean
  outdatedCi: boolean
  staleReviewOrCi: boolean
  staleDays: number
  olderReleases: boolean
  staleOrResolvedApprovals: boolean
}

export interface CustomRule {
  id: string
  name: string
  enabled: boolean
  repoPattern?: string
  reasons?: NotificationReason[]
  authorPattern?: string
  isBotAuthor?: boolean
  titleRegex?: string
  states?: EnrichedState[]
  olderThanDays?: number
  readState?: 'any' | 'unread' | 'read'
  action: RuleAction
}

export interface DismissedEntry {
  id: string
  notificationId: string
  repoFullName: string
  title: string
  reason: NotificationReason
  subjectKind: SubjectKind
  subjectNumber?: number
  subjectUrl: string
  ruleId: string
  ruleName: string
  action: RuleAction
  dismissedAt: string
  dryRun: boolean
}

export interface AppSettings {
  autoDismissEnabled: boolean
  dryRun: boolean
  theme: ThemeMode
  grouping: GroupingMode
  hideIssueNumber: boolean
  hideBotAvatars: boolean
  injectMinimalCss: boolean
  showReactions: boolean
  presets: PresetRulesConfig
}

export interface AuthStatus {
  configured: boolean
  source: 'manual' | 'env' | 'gh-cli' | 'none'
  maskedToken?: string
  login?: string
  avatarUrl?: string
  error?: string
  ghCliAvailable: boolean
}

export interface SyncStatus {
  syncing: boolean
  enriching: boolean
  progressPages: number
  progressCount: number
  lastSyncedAt?: string
  nextPollAt?: string
  error?: string
  rateLimitResetAt?: number | null
  dismissedLastSync: number
}

export interface BrowserLoadError {
  url: string
  code: number
  description: string
}

export interface BrowserPaneState {
  url: string
  title: string
  loading: boolean
  transitioning: boolean
  loadError: BrowserLoadError | null
  canGoBack: boolean
  canGoForward: boolean
  collapsed: boolean
}

export interface WindowLayoutState {
  width: number
  height: number
  sidebarWidth: number
  browserCollapsed: boolean
}

export interface RepoGroup {
  repoFullName: string
  repoOwner: string
  repoName: string
  repoOwnerAvatarUrl?: string
  items: NotificationItem[]
  unreadCount: number
  categoryCounts: CategoryCounts
}

export interface InitialStatePayload {
  notifications: NotificationItem[]
  dismissed: DismissedEntry[]
  settings: AppSettings
  customRules: CustomRule[]
  authStatus: AuthStatus
  syncStatus: SyncStatus
  layout: WindowLayoutState
  browserState: BrowserPaneState
  resolvedTheme: 'light' | 'dark'
  hasTrafficLights: boolean
}

export interface BrowserBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface IpcApi {
  getInitialState: () => Promise<InitialStatePayload>
  syncNow: (force?: boolean) => Promise<void>
  refreshItem: (id: string) => Promise<void>
  markRead: (id: string) => Promise<void>
  markDone: (id: string) => Promise<void>
  markManyDone: (ids: string[]) => Promise<void>
  unsubscribe: (id: string) => Promise<void>
  togglePin: (id: string) => Promise<boolean>
  clearDismissedLog: () => Promise<void>
  updateSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>
  saveCustomRules: (rules: CustomRule[]) => Promise<CustomRule[]>
  setManualToken: (token: string | null) => Promise<AuthStatus>
  refreshAuth: () => Promise<AuthStatus>
  openUrlInPane: (url: string) => Promise<void>
  openExternalUrl: (url: string) => Promise<void>
  browserNavigate: (action: 'back' | 'forward' | 'reload') => Promise<void>
  setBrowserLayout: (bounds: BrowserBounds, visible: boolean) => Promise<void>
  saveSidebarLayout: (sidebarWidth: number, collapsed: boolean) => Promise<void>
  onNotificationsUpdated: (cb: (items: NotificationItem[]) => void) => () => void
  onDismissedUpdated: (cb: (entries: DismissedEntry[]) => void) => () => void
  onSyncStatus: (cb: (status: SyncStatus) => void) => () => void
  onBrowserState: (cb: (state: BrowserPaneState) => void) => () => void
  onThemeResolved: (cb: (theme: 'light' | 'dark') => void) => () => void
  onTrafficLightsChanged: (cb: (visible: boolean) => void) => () => void
  onShortcutMarkDone: (cb: () => void) => () => void
}
