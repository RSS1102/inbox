<script setup lang="ts">
import type { DismissedEntry } from '../../shared/types'
import { formatRelativeTime } from '../../shared/filter'
import RepoAvatar from './RepoAvatar.vue'

interface Props {
  entries: DismissedEntry[]
}

interface Emits {
  (e: 'open', entry: DismissedEntry): void
  (e: 'clear'): void
}

defineProps<Props>()
const emit = defineEmits<Emits>()
</script>

<template>
  <div class="flex flex-1 flex-col min-h-0 overflow-hidden">
    <div
      v-if="entries.length > 0"
      class="text-[11px] text-neutral-500 px-3 py-1.5 border-b border-neutral-200/70 flex shrink-0 items-center justify-between dark:border-neutral-800/70"
    >
      <span>{{ entries.length }} auto-dismissed</span>
      <button
        type="button"
        class="text-[11px] text-neutral-500 border-0 bg-transparent cursor-pointer hover:text-red-500"
        @click="emit('clear')"
      >
        Clear log
      </button>
    </div>

    <div class="flex-1 min-h-0 [scrollbar-gutter:stable] overflow-y-auto">
      <div
        v-if="entries.length === 0"
        class="text-neutral-400 px-6 py-16 text-center flex flex-col items-center justify-center"
      >
        <span class="i-lucide-sparkles text-2xl mb-2 opacity-60" />
        <p class="text-xs text-neutral-600 font-medium m-0 dark:text-neutral-300">
          No auto-dismissed items yet
        </p>
        <p class="text-[11px] mt-1">
          Noise cleared by rules appears here so you can audit or open anything anytime.
        </p>
      </div>

      <div
        v-for="entry in entries"
        :key="entry.id"
        class="px-3 py-2 border-b border-neutral-200/70 cursor-pointer transition-colors dark:border-neutral-800/70 hover:bg-neutral-100/80 dark:hover:bg-neutral-800/50"
        @click="emit('open', entry)"
      >
        <div class="flex gap-2 items-start justify-between">
          <p class="text-[12px] text-neutral-700 m-0 line-clamp-2 dark:text-neutral-300">
            {{ entry.title }}
          </p>
          <span class="text-[10.5px] text-neutral-400 shrink-0 tabular-nums">
            {{ formatRelativeTime(entry.dismissedAt) }}
          </span>
        </div>

        <div class="text-[10.5px] mt-1 flex flex-wrap gap-1.5 items-center">
          <span class="text-neutral-500 flex gap-1.5 max-w-40 min-w-0 items-center dark:text-neutral-400">
            <RepoAvatar :repo-full-name="entry.repoFullName" />
            <span class="truncate">{{ entry.repoFullName }}</span>
          </span>
          <span class="text-[10px] text-neutral-600 px-1.5 py-0.25 rounded bg-neutral-200/70 dark:text-neutral-300 dark:bg-neutral-800">
            {{ entry.ruleName }}
          </span>
          <span class="text-[10px] text-neutral-400">
            {{ entry.action }}
          </span>
        </div>
      </div>
    </div>
  </div>
</template>
