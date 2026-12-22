<script setup lang="ts">
import type { AppSettings, NotificationItem, RepoGroup } from '../../shared/types'
import { shallowRef } from 'vue'
import NotificationRow from './NotificationRow.vue'

interface Props {
  items: NotificationItem[]
  repoGroups: RepoGroup[]
  selectedId: string | null
  settings: AppSettings
  syncing: boolean
  progressPages: number
  progressCount: number
  enriching: boolean
}

interface Emits {
  (e: 'select', item: NotificationItem): void
  (e: 'markDone', id: string): void
  (e: 'markRepoDone', repoFullName: string): void
  (e: 'unsubscribe', id: string): void
  (e: 'togglePin', id: string): void
}

defineProps<Props>()
const emit = defineEmits<Emits>()

const collapsedRepos = shallowRef<Set<string>>(new Set())

function toggleRepo(repoFullName: string): void {
  const next = new Set(collapsedRepos.value)
  if (next.has(repoFullName))
    next.delete(repoFullName)
  else
    next.add(repoFullName)
  collapsedRepos.value = next
}
</script>

<template>
  <div class="flex-1 overflow-y-auto">
    <div
      v-if="syncing"
      class="text-[11px] text-sky-700 px-3 py-1.5 border-b border-neutral-200/70 bg-sky-500/8 flex gap-2 items-center dark:text-sky-300 dark:border-neutral-800/70"
    >
      <span class="i-lucide-loader-2 text-xs animate-spin" />
      <span v-if="enriching">Enriching thread states & running rules…</span>
      <span v-else-if="progressPages > 0">
        Fetching inbox · page {{ progressPages }} ({{ progressCount }} items)…
      </span>
      <span v-else>Syncing GitHub notifications…</span>
    </div>

    <div
      v-if="items.length === 0 && !syncing"
      class="text-neutral-400 px-6 py-16 text-center flex flex-col items-center justify-center"
    >
      <span class="i-lucide-inbox text-2xl mb-2 opacity-60" />
      <p class="text-xs text-neutral-600 font-medium m-0 dark:text-neutral-300">
        All clear
      </p>
      <p class="text-[11px] mt-1">
        No notifications match the current view.
      </p>
    </div>

    <template v-else-if="settings.grouping === 'flat'">
      <NotificationRow
        v-for="item in items"
        :key="item.id"
        :item="item"
        :selected="selectedId === item.id"
        :settings="settings"
        @select="emit('select', $event)"
        @mark-done="emit('markDone', $event)"
        @unsubscribe="emit('unsubscribe', $event)"
        @toggle-pin="emit('togglePin', $event)"
      />
    </template>

    <template v-else>
      <div
        v-for="group in repoGroups"
        :key="group.repoFullName"
      >
        <div
          class="px-2.5 py-1.5 border-b border-neutral-200/80 bg-neutral-50/95 flex cursor-pointer items-center top-0 justify-between sticky z-10 backdrop-blur dark:border-neutral-800/80 dark:bg-neutral-900/95"
          @click="toggleRepo(group.repoFullName)"
        >
          <div class="flex gap-1.5 min-w-0 items-center">
            <span
              class="text-xs text-neutral-400 transition-transform"
              :class="collapsedRepos.has(group.repoFullName) ? 'i-lucide-chevron-right' : 'i-lucide-chevron-down'"
            />
            <span class="text-[11.5px] text-neutral-700 font-semibold truncate dark:text-neutral-200">
              {{ group.repoFullName }}
            </span>
            <span class="text-[10px] text-neutral-600 px-1.5 rounded-full bg-neutral-200/80 tabular-nums dark:text-neutral-400 dark:bg-neutral-800">
              {{ group.items.length }}
            </span>
          </div>

          <button
            type="button"
            class="icon-btn text-[11px] p-1! hover:text-emerald-600! dark:hover:text-emerald-400!"
            :title="`Mark all ${group.items.length} in ${group.repoFullName} done`"
            @click.stop="emit('markRepoDone', group.repoFullName)"
          >
            <span class="i-lucide-check-check text-xs" />
          </button>
        </div>

        <template v-if="!collapsedRepos.has(group.repoFullName)">
          <NotificationRow
            v-for="item in group.items"
            :key="item.id"
            :item="item"
            :selected="selectedId === item.id"
            :settings="settings"
            @select="emit('select', $event)"
            @mark-done="emit('markDone', $event)"
            @unsubscribe="emit('unsubscribe', $event)"
            @toggle-pin="emit('togglePin', $event)"
          />
        </template>
      </div>
    </template>
  </div>
</template>
