<script setup lang="ts">
import type { BrowserPaneState, NotificationItem } from '../../shared/types'
import { onBeforeUnmount, shallowRef, watch } from 'vue'
import { copyTextToClipboard } from '../utils/clipboard'

interface Props {
  browserState: BrowserPaneState
  activeItem: NotificationItem | null
}

interface Emits {
  (e: 'navigate', action: 'back' | 'forward' | 'reload'): void
  (e: 'openExternal', url: string): void
  (e: 'markDone', id: string): void
  (e: 'unsubscribe', id: string): void
  (e: 'togglePin', id: string): void
  (e: 'collapse'): void
}

const props = defineProps<Props>()

const emit = defineEmits<Emits>()

const COPIED_FEEDBACK_MS = 1500

const copied = shallowRef(false)
let copiedTimer: ReturnType<typeof setTimeout> | null = null
let unmounted = false

function clearCopiedTimer(): void {
  if (copiedTimer !== null) {
    clearTimeout(copiedTimer)
    copiedTimer = null
  }
}

function resetCopied(): void {
  clearCopiedTimer()
  copied.value = false
}

async function copyUrl(): Promise<void> {
  const url = props.browserState.url
  if (!url)
    return

  const ok = await copyTextToClipboard(url)
  if (!ok || unmounted || props.browserState.url !== url)
    return

  copied.value = true
  clearCopiedTimer()
  copiedTimer = setTimeout(() => {
    copiedTimer = null
    copied.value = false
  }, COPIED_FEEDBACK_MS)
}

watch(() => props.browserState.url, () => {
  resetCopied()
})

onBeforeUnmount(() => {
  unmounted = true
  resetCopied()
})
</script>

<template>
  <div class="app-drag px-2.5 border-b panel-border bg-neutral-50/80 flex shrink-0 gap-1.5 h-[38px] items-center relative dark:bg-[#0d1117]">
    <div class="app-no-drag flex gap-0.5 items-center">
      <button
        type="button"
        class="icon-btn"
        title="Back"
        :disabled="!browserState.canGoBack"
        @click="emit('navigate', 'back')"
      >
        <span class="i-lucide-arrow-left text-xs" />
      </button>
      <button
        type="button"
        class="icon-btn"
        title="Forward"
        :disabled="!browserState.canGoForward"
        @click="emit('navigate', 'forward')"
      >
        <span class="i-lucide-arrow-right text-xs" />
      </button>
      <button
        type="button"
        class="icon-btn"
        title="Reload page"
        :disabled="!browserState.url"
        @click="emit('navigate', 'reload')"
      >
        <span
          class="i-lucide-rotate-cw text-xs"
          :class="browserState.loading || browserState.transitioning ? 'animate-spin text-sky-500' : ''"
        />
      </button>
    </div>

    <button
      type="button"
      class="group app-no-drag text-[11.5px] px-2.5 py-1 text-left border rounded-md flex flex-1 gap-1.5 min-w-0 cursor-pointer transition-colors duration-150 items-center relative overflow-hidden focus-visible:outline-none disabled:cursor-default focus-visible:ring-1 focus-visible:ring-sky-500/60"
      :class="copied
        ? 'border-emerald-500/45 bg-emerald-50 text-neutral-700 dark:border-emerald-500/40 dark:bg-[#13241e] dark:text-neutral-200'
        : 'panel-border bg-white text-neutral-500 dark:bg-neutral-900 dark:text-neutral-400 enabled:hover:border-neutral-300 enabled:hover:bg-neutral-100/70 enabled:hover:text-neutral-700 enabled:active:bg-neutral-200/60 dark:enabled:hover:border-neutral-700 dark:enabled:hover:bg-neutral-800/80 dark:enabled:hover:text-neutral-200 dark:enabled:active:bg-neutral-800'"
      :disabled="!browserState.url"
      :title="browserState.url ? (copied ? 'Copied URL to clipboard' : 'Click to copy URL') : undefined"
      :aria-label="browserState.url ? (copied ? 'Copied URL to clipboard' : `Copy URL: ${browserState.url}`) : 'No URL loaded'"
      @click="copyUrl"
    >
      <span class="i-octicon-mark-github-16 text-xs opacity-60 shrink-0" aria-hidden="true" />
      <span class="flex-1 truncate">
        {{ browserState.url || 'Select a notification to open on GitHub' }}
      </span>
      <span
        v-if="browserState.url"
        class="i-lucide-copy text-xs opacity-0 shrink-0 transition-opacity duration-150"
        :class="copied ? '' : 'group-hover:opacity-65 group-focus-visible:opacity-65'"
        aria-hidden="true"
      />
      <span
        v-if="browserState.url"
        class="text-[11px] text-emerald-700 font-medium pl-6 pr-2.5 inline-flex gap-1 pointer-events-none transition-opacity duration-150 items-center inset-y-0 right-0 absolute from-emerald-50 to-transparent via-emerald-50 via-75% bg-gradient-to-l dark:text-emerald-300 dark:from-[#13241e] dark:via-[#13241e]"
        :class="copied ? 'opacity-100' : 'opacity-0'"
        aria-hidden="true"
      >
        <span class="i-lucide-check text-xs" />
        <span>Copied</span>
      </span>
    </button>

    <div class="app-no-drag flex gap-1 items-center">
      <template v-if="activeItem">
        <button
          type="button"
          class="text-[11.5px] text-emerald-700 font-medium px-2 py-1 border border-emerald-600/30 rounded-md bg-emerald-500/12 inline-flex gap-1 cursor-pointer transition-colors items-center dark:text-emerald-300 hover:bg-emerald-500/20"
          title="Mark done & open next (Alt+X)"
          @click="emit('markDone', activeItem.id)"
        >
          <span class="i-lucide-check text-xs" />
          <span>Done</span>
          <kbd class="text-[10px] font-sans ml-0.5 px-1 rounded bg-emerald-500/15 opacity-80">⌥X</kbd>
        </button>

        <button
          type="button"
          class="icon-btn"
          :class="activeItem.pinned ? 'text-amber-500!' : ''"
          :title="activeItem.pinned ? 'Unpin' : 'Pin notification (s)'"
          @click="emit('togglePin', activeItem.id)"
        >
          <span class="i-lucide-pin text-xs" />
        </button>

        <button
          type="button"
          class="icon-btn"
          title="Unsubscribe & mark done (m)"
          @click="emit('unsubscribe', activeItem.id)"
        >
          <span class="i-lucide-bell-off text-xs" />
        </button>
      </template>

      <button
        v-if="browserState.url"
        type="button"
        class="icon-btn"
        title="Open in default browser"
        @click="emit('openExternal', browserState.url)"
      >
        <span class="i-lucide-external-link text-xs" />
      </button>

      <button
        type="button"
        class="icon-btn"
        title="Collapse browser pane"
        @click="emit('collapse')"
      >
        <span class="i-lucide-x text-xs" />
      </button>
    </div>

    <div
      class="h-[2px] pointer-events-none transition-opacity duration-200 bottom-0 left-0 right-0 absolute overflow-hidden"
      :class="browserState.loading || browserState.transitioning ? 'opacity-100' : 'opacity-0'"
    >
      <div
        class="bg-sky-500/85 h-full w-1/2 dark:bg-sky-400/85"
        :class="browserState.loading || browserState.transitioning ? 'browser-progress-bar' : ''"
      />
    </div>
  </div>
</template>
