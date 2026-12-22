<script setup lang="ts">
import type { AppSettings, AuthStatus, FilterTab, SyncStatus } from '../../shared/types'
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

interface Props {
  activeTab: FilterTab
  searchQuery: string
  settings: AppSettings
  authStatus: AuthStatus
  syncStatus: SyncStatus
  counts: TabCounts
  browserCollapsed: boolean
  hasTrafficLights: boolean
}

interface Emits {
  (e: 'update:activeTab', tab: FilterTab): void
  (e: 'update:searchQuery', query: string): void
  (e: 'sync'): void
  (e: 'toggleGrouping'): void
  (e: 'cycleTheme'): void
  (e: 'toggleBrowser'): void
  (e: 'openSettings'): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

const searchInput = useTemplateRef<HTMLInputElement>('searchInput')

const tabs = computed<Array<{ id: FilterTab, label: string, count: number }>>(() => [
  { id: 'inbox', label: 'Inbox', count: props.counts.inbox },
  { id: 'unread', label: 'Unread', count: props.counts.unread },
  { id: 'mentions', label: 'Mentions', count: props.counts.mentions },
  { id: 'participating', label: 'Active', count: props.counts.participating },
  { id: 'pinned', label: 'Pinned', count: props.counts.pinned },
  { id: 'dismissed', label: 'Dismissed', count: props.counts.dismissed },
])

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
      :class="hasTrafficLights ? 'pl-[88px]' : 'pl-2.5'"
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

    <div class="px-2.5 pb-2">
      <div class="flex items-center relative">
        <span class="i-lucide-search text-xs text-neutral-400 pointer-events-none left-2 absolute" />
        <input
          ref="searchInput"
          :value="searchQuery"
          type="text"
          placeholder="Filter by repo, title, #number… (/)"
          class="text-xs text-neutral-800 py-1 pl-7 pr-6 outline-none border panel-border rounded-md bg-white w-full dark:text-neutral-100 placeholder:text-neutral-400 focus:border-sky-500 dark:bg-neutral-900"
          @input="emit('update:searchQuery', ($event.target as HTMLInputElement).value)"
        >
        <button
          v-if="searchQuery"
          type="button"
          class="icon-btn right-1 absolute p-0.5!"
          title="Clear filter"
          @click="emit('update:searchQuery', '')"
        >
          <span class="i-lucide-x text-xs" />
        </button>
      </div>

      <div class="mt-2 flex flex-wrap gap-1">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          type="button"
          class="text-[11px] font-medium px-2 py-0.75 border rounded-md inline-flex gap-1 cursor-pointer transition-colors items-center"
          :class="activeTab === tab.id
            ? 'border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900'
            : 'border-transparent bg-neutral-200/60 text-neutral-600 hover:bg-neutral-200 dark:bg-neutral-800/70 dark:text-neutral-300 dark:hover:bg-neutral-800'"
          @click="emit('update:activeTab', tab.id)"
        >
          <span>{{ tab.label }}</span>
          <span
            v-if="tab.count > 0"
            class="text-[10px] opacity-75 tabular-nums"
          >
            {{ tab.count }}
          </span>
        </button>
      </div>
    </div>

    <div
      v-if="syncStatus.error"
      class="text-[11px] text-red-600 px-3 py-1.5 border-t border-red-500/20 bg-red-500/10 flex gap-1.5 items-center dark:text-red-400"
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
