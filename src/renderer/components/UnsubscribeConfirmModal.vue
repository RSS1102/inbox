<script setup lang="ts">
import type { NotificationItem } from '../../shared/types'
import { computed, onMounted, useTemplateRef } from 'vue'
import { resolveSubjectNumber } from '../../shared/url'

interface Props {
  item: NotificationItem
}

interface Emits {
  (e: 'cancel'): void
  (e: 'confirm'): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

const cancelButtonRef = useTemplateRef<HTMLButtonElement>('cancelButtonRef')
const subjectNumber = computed(() => resolveSubjectNumber(props.item))

onMounted(() => {
  cancelButtonRef.value?.focus()
})
</script>

<template>
  <div
    class="p-6 bg-black/45 flex items-center inset-0 justify-center fixed z-50 backdrop-blur-xs"
    role="dialog"
    aria-modal="true"
    aria-labelledby="unsubscribe-confirm-title"
    @click.self="emit('cancel')"
  >
    <div class="border panel-border rounded-xl bg-white flex flex-col max-w-md w-full shadow-2xl overflow-hidden dark:bg-[#161b22]">
      <div class="px-5 py-3.5 border-b panel-border flex items-center justify-between">
        <div class="flex gap-2 items-center">
          <span class="i-lucide-bell-off text-sm text-red-600 dark:text-red-400" aria-hidden="true" />
          <h2
            id="unsubscribe-confirm-title"
            class="text-sm text-neutral-900 font-semibold m-0 dark:text-neutral-100"
          >
            Unsubscribe & mute thread?
          </h2>
        </div>
        <button
          type="button"
          class="icon-btn"
          title="Cancel (Esc)"
          aria-label="Cancel"
          @click="emit('cancel')"
        >
          <span class="i-lucide-x text-sm" aria-hidden="true" />
        </button>
      </div>

      <div class="px-5 py-4 space-y-3">
        <div class="px-3 py-2.5 border panel-border rounded-lg bg-neutral-50/80 dark:bg-[#0d1117]">
          <div class="text-[11px] text-neutral-600 flex gap-1.5 items-center dark:text-neutral-400">
            <span class="truncate">{{ item.repoFullName }}</span>
            <span v-if="subjectNumber" class="shrink-0 tabular-nums">#{{ subjectNumber }}</span>
          </div>
          <p class="text-xs text-neutral-900 leading-snug font-medium mb-0 mt-1 break-words line-clamp-2 dark:text-neutral-100">
            {{ item.title }}
          </p>
        </div>

        <p class="text-xs text-neutral-600 leading-relaxed m-0 dark:text-neutral-400">
          This thread will be marked as done and muted on GitHub. You won't receive further notifications unless you are mentioned.
        </p>
      </div>

      <div class="px-5 py-3 border-t panel-border bg-neutral-50/70 flex gap-2 items-center justify-end dark:bg-[#0d1117]">
        <button
          ref="cancelButtonRef"
          type="button"
          class="text-xs text-neutral-700 font-medium px-3 py-1.5 border panel-border rounded-md bg-white cursor-pointer transition-colors dark:text-neutral-200 focus-visible:outline-none dark:bg-neutral-800 hover:bg-neutral-100 focus-visible:ring-2 focus-visible:ring-sky-500/70 dark:hover:bg-neutral-700"
          @click="emit('cancel')"
        >
          Cancel
        </button>
        <button
          type="button"
          class="text-xs text-white font-medium px-3 py-1.5 border-0 rounded-md bg-red-600 inline-flex gap-1.5 cursor-pointer transition-colors items-center focus-visible:outline-none hover:bg-red-700 focus-visible:ring-2 focus-visible:ring-red-500/70 focus-visible:ring-offset-1 dark:hover:bg-red-500 dark:focus-visible:ring-offset-[#0d1117]"
          @click="emit('confirm')"
        >
          <span class="i-lucide-bell-off text-xs" aria-hidden="true" />
          <span>Unsubscribe</span>
        </button>
      </div>
    </div>
  </div>
</template>
