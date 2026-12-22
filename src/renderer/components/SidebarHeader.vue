<script setup lang="ts">
import type { SubjectTypeCounts } from '../../shared/filter'
import type { AppSettings, AuthStatus, FilterTab, SubjectTypeFilter, SyncStatus } from '../../shared/types'
import { computed, onBeforeUnmount, shallowRef, useTemplateRef, watch } from 'vue'
import { formatRateLimitResetLabel, isRateLimitError } from '../../shared/rate-limit'

interface TabCounts {
  inbox: number
  unread: number
  participating: number
  mentions: number
  pinned: number
  dismissed: number
}

interface SubjectTypeOption {
  id: SubjectTypeFilter
  label: string
  title: string
  icon: string
  activeIconClass: string
}

interface FilterTabOption {
  id: FilterTab
  label: string
  title: string
  icon: string
  iconClass: string
}

interface Props {
  activeTab: FilterTab
  subjectType: SubjectTypeFilter
  searchQuery: string
  settings: AppSettings
  authStatus: AuthStatus
  syncStatus: SyncStatus
  counts: TabCounts
  subjectTypeCounts: SubjectTypeCounts
  browserCollapsed: boolean
  hasTrafficLights: boolean
}

interface Emits {
  (e: 'update:activeTab', tab: FilterTab): void
  (e: 'update:subjectType', type: SubjectTypeFilter): void
  (e: 'update:searchQuery', query: string): void
  (e: 'sync'): void
  (e: 'toggleGrouping'): void
  (e: 'cycleTheme'): void
  (e: 'toggleBrowser'): void
  (e: 'openSettings'): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

const SUBJECT_TYPE_OPTIONS: readonly SubjectTypeOption[] = [
  {
    id: 'all',
    label: 'All',
    title: 'All notification types',
    icon: 'i-lucide-layers',
    activeIconClass: 'text-neutral-700 dark:text-neutral-200',
  },
  {
    id: 'issues',
    label: 'Issues',
    title: 'Issues',
    icon: 'i-octicon-issue-opened-16',
    activeIconClass: 'text-emerald-600 dark:text-emerald-400',
  },
  {
    id: 'prs',
    label: 'PRs',
    title: 'Pull requests',
    icon: 'i-octicon-git-pull-request-16',
    activeIconClass: 'text-purple-600 dark:text-purple-400',
  },
  {
    id: 'others',
    label: 'Others',
    title: 'Discussions, releases, commits & other',
    icon: 'i-lucide-sparkles',
    activeIconClass: 'text-sky-600 dark:text-sky-400',
  },
]

const FILTER_TABS: readonly FilterTabOption[] = [
  {
    id: 'inbox',
    label: 'Inbox',
    title: 'Inbox',
    icon: 'i-lucide-inbox',
    iconClass: 'text-neutral-500 dark:text-neutral-400',
  },
  {
    id: 'unread',
    label: 'Unread',
    title: 'Unread',
    icon: 'i-lucide-bell-dot',
    iconClass: 'text-sky-500 dark:text-sky-400',
  },
  {
    id: 'mentions',
    label: 'Mentions',
    title: 'Mentions & review requests',
    icon: 'i-lucide-at-sign',
    iconClass: 'text-purple-500 dark:text-purple-400',
  },
  {
    id: 'participating',
    label: 'Active',
    title: 'Participating & active threads',
    icon: 'i-lucide-flame',
    iconClass: 'text-orange-500 dark:text-orange-400',
  },
  {
    id: 'pinned',
    label: 'Pinned',
    title: 'Pinned',
    icon: 'i-lucide-pin',
    iconClass: 'text-amber-500 dark:text-amber-400',
  },
  {
    id: 'dismissed',
    label: 'Dismissed',
    title: 'Auto-dismissed log',
    icon: 'i-lucide-archive',
    iconClass: 'text-neutral-500 dark:text-neutral-400',
  },
]

const searchInput = useTemplateRef<HTMLInputElement>('searchInput')

const themeIcon = computed(() => {
  if (props.settings.theme === 'dark')
    return 'i-lucide-moon'
  if (props.settings.theme === 'light')
    return 'i-lucide-sun'
  return 'i-lucide-monitor'
})

const now = shallowRef(Date.now())
let countdownTimer: ReturnType<typeof setInterval> | null = null

function clearCountdownTimer(): void {
  if (countdownTimer !== null) {
    clearInterval(countdownTimer)
    countdownTimer = null
  }
}

const activeResetAt = computed<number | null>(() => {
  const resetAt = props.syncStatus.rateLimitResetAt
  return typeof resetAt === 'number' && Number.isFinite(resetAt)
    ? resetAt
    : null
})

watch(
  activeResetAt,
  (resetAt) => {
    clearCountdownTimer()
    if (resetAt === null)
      return

    now.value = Date.now()
    if (now.value >= resetAt)
      return

    countdownTimer = setInterval(() => {
      const current = Date.now()
      now.value = current
      if (current >= resetAt)
        clearCountdownTimer()
    }, 1000)
  },
  { immediate: true },
)

onBeforeUnmount(clearCountdownTimer)

const isRateLimited = computed(() => activeResetAt.value !== null || isRateLimitError(props.syncStatus.error))

const resetCountdownLabel = computed(() => {
  return activeResetAt.value !== null
    ? formatRateLimitResetLabel(activeResetAt.value, now.value)
    : ''
})

const errorTooltip = computed(() => {
  const error = props.syncStatus.error
  if (!error)
    return ''
  if (activeResetAt.value !== null)
    return `${error} (Resets at ${new Date(activeResetAt.value).toLocaleTimeString()})`
  return error
})

function onSearchEscape(): void {
  if (props.searchQuery) {
    emit('update:searchQuery', '')
    return
  }
  searchInput.value?.blur()
}

function focusSearch(): void {
  searchInput.value?.focus()
  searchInput.value?.select()
}

defineExpose({ focusSearch })
</script>

<template>
  <header class="border-b panel-border bg-neutral-50/70 shrink-0 dark:bg-[#0d1117]">
    <div
      class="app-drag pr-2.5 flex gap-2 h-[38px] select-none items-center justify-between"
      :class="hasTrafficLights ? 'pl-[88px]' : 'pl-4'"
    >
      <div class="flex gap-1.5 min-w-0 items-center">
        <img
          v-if="authStatus.avatarUrl"
          :src="authStatus.avatarUrl"
          :alt="authStatus.login"
          class="rounded-full shrink-0 h-4.5 w-4.5"
        >
        <span
          v-else
          class="i-octicon-bell-16 text-sm text-neutral-500 shrink-0"
        />
        <span class="text-xs text-neutral-800 tracking-tight font-semibold truncate dark:text-neutral-100">
          {{ authStatus.login ? authStatus.login : 'Notifications' }}
        </span>
        <span
          v-if="settings.dryRun"
          class="text-[9.5px] text-orange-600 font-medium px-1.25 py-0.25 rounded bg-orange-500/15 shrink-0 dark:text-orange-400"
        >
          DRY RUN
        </span>
      </div>

      <div class="app-no-drag flex shrink-0 gap-0.5 items-center">
        <button
          type="button"
          class="icon-btn"
          :title="syncStatus.syncing ? 'Syncing…' : 'Force refresh (r)'"
          :disabled="syncStatus.syncing || !authStatus.configured"
          @click="emit('sync')"
        >
          <span
            class="i-lucide-refresh-cw text-xs"
            :class="syncStatus.syncing ? 'animate-spin text-sky-500' : ''"
          />
        </button>

        <button
          type="button"
          class="icon-btn"
          :title="settings.grouping === 'flat' ? 'Switch to Group by Repo' : 'Switch to Flat List'"
          @click="emit('toggleGrouping')"
        >
          <span
            class="text-xs"
            :class="settings.grouping === 'flat' ? 'i-lucide-list' : 'i-lucide-folder-tree'"
          />
        </button>

        <button
          type="button"
          class="icon-btn"
          :title="`Theme: ${settings.theme}`"
          @click="emit('cycleTheme')"
        >
          <span class="text-xs" :class="themeIcon" />
        </button>

        <button
          type="button"
          class="icon-btn"
          :title="browserCollapsed ? 'Show browser pane' : 'Collapse browser pane'"
          @click="emit('toggleBrowser')"
        >
          <span
            class="text-xs"
            :class="browserCollapsed ? 'i-lucide-panel-right-open' : 'i-lucide-panel-right-close'"
          />
        </button>

        <button
          type="button"
          class="icon-btn"
          title="Settings & Auto-Dismiss Rules"
          @click="emit('openSettings')"
        >
          <span class="i-lucide-sliders-horizontal text-xs" />
        </button>
      </div>
    </div>

    <div class="px-4 pb-2">
      <div class="flex items-center relative">
        <span class="i-lucide-search text-xs text-neutral-400 pointer-events-none left-2.5 absolute" />
        <input
          ref="searchInput"
          :value="searchQuery"
          type="text"
          placeholder="Filter by repo, title, #number… (/)"
          class="text-xs text-neutral-800 py-1 pl-7.5 pr-6 outline-none border panel-border rounded-md bg-white w-full dark:text-neutral-100 placeholder:text-neutral-400 focus:border-sky-500 dark:bg-neutral-900"
          @input="emit('update:searchQuery', ($event.target as HTMLInputElement).value)"
          @keydown.escape="onSearchEscape"
        >
        <button
          v-if="searchQuery"
          type="button"
          class="icon-btn right-1 absolute p-0.5!"
          aria-label="Clear search"
          title="Clear search (Esc)"
          @click="emit('update:searchQuery', '')"
        >
          <span class="i-lucide-x text-xs" />
        </button>
      </div>

      <div
        role="group"
        aria-label="Filter by notification type"
        class="mt-2 p-0.5 border border-neutral-200/80 rounded-lg bg-neutral-200/50 flex gap-0.5 items-center dark:border-neutral-800 dark:bg-neutral-900/90"
      >
        <button
          v-for="option in SUBJECT_TYPE_OPTIONS"
          :key="option.id"
          type="button"
          class="text-[11px] font-medium px-1.5 py-1 border-0 rounded-md flex flex-auto gap-1 min-w-0 cursor-pointer transition-all items-center justify-center"
          :class="subjectType === option.id
            ? 'bg-white text-neutral-900 shadow-xs dark:bg-neutral-800 dark:text-neutral-50'
            : 'bg-transparent text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-200'"
          :title="`${option.title} (${subjectTypeCounts[option.id]})`"
          :aria-pressed="subjectType === option.id"
          @click="emit('update:subjectType', option.id)"
        >
          <span
            class="text-[11.5px] shrink-0"
            :class="[option.icon, subjectType === option.id ? option.activeIconClass : 'opacity-70']"
          />
          <span class="truncate">{{ option.label }}</span>
          <span
            v-if="subjectTypeCounts[option.id] > 0"
            class="text-[10px] shrink-0 tabular-nums"
            :class="subjectType === option.id ? 'text-neutral-500 dark:text-neutral-400' : 'opacity-65'"
          >
            {{ subjectTypeCounts[option.id] }}
          </span>
        </button>
      </div>

      <div
        role="group"
        aria-label="Filter by status"
        class="mt-1.5 gap-1 grid grid-cols-3"
      >
        <button
          v-for="tab in FILTER_TABS"
          :key="tab.id"
          type="button"
          class="text-[11px] font-medium px-2 py-1 border rounded-md flex gap-1 min-w-0 cursor-pointer transition-colors items-center justify-between"
          :class="activeTab === tab.id
            ? 'border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900'
            : 'border-transparent bg-neutral-200/55 text-neutral-600 hover:bg-neutral-200/90 hover:text-neutral-900 dark:bg-neutral-800/65 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-neutral-100'"
          :title="`${tab.title} (${counts[tab.id]})`"
          :aria-pressed="activeTab === tab.id"
          @click="emit('update:activeTab', tab.id)"
        >
          <span class="flex gap-1.25 min-w-0 items-center">
            <span
              class="text-[11.5px] shrink-0"
              :class="[tab.icon, activeTab === tab.id ? '' : tab.iconClass]"
            />
            <span class="truncate">{{ tab.label }}</span>
          </span>
          <span
            v-if="counts[tab.id] > 0"
            class="text-[10px] shrink-0 tabular-nums"
            :class="activeTab === tab.id ? 'opacity-80' : 'opacity-65'"
          >
            {{ counts[tab.id] }}
          </span>
        </button>
      </div>
    </div>

    <div
      v-if="syncStatus.error"
      class="text-[11px] text-red-600 px-4 py-1.5 border-t border-red-500/20 bg-red-500/10 flex gap-1.5 items-center dark:text-red-400"
      :title="errorTooltip"
    >
      <span class="i-lucide-alert-circle text-xs shrink-0" />
      <template v-if="isRateLimited">
        <span class="truncate">Rate limited by GitHub</span>
        <template v-if="resetCountdownLabel">
          <span class="opacity-60 shrink-0">·</span>
          <span class="shrink-0 tabular-nums">{{ resetCountdownLabel }}</span>
        </template>
      </template>
      <span v-else class="truncate">{{ syncStatus.error }}</span>
    </div>
  </header>
</template>
