<script setup lang="ts">
import type { BrowserPaneState, NotificationItem } from '../../shared/types'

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

defineProps<Props>()
const emit = defineEmits<Emits>()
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

    <div class="app-no-drag text-[11.5px] text-neutral-500 px-2.5 py-1 border panel-border rounded-md bg-white flex flex-1 gap-1.5 min-w-0 items-center dark:text-neutral-400 dark:bg-neutral-900">
      <span class="i-octicon-mark-github-16 text-xs opacity-60 shrink-0" />
      <span class="truncate">
        {{ browserState.url || 'Select a notification to open on GitHub' }}
      </span>
    </div>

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
