<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import { resolveRepoAvatarUrl, splitRepoFullName } from '../../shared/filter'

interface Props {
  repoFullName: string
  repoOwner?: string
  avatarUrl?: string
}

const props = defineProps<Props>()

const failed = shallowRef(false)

const owner = computed(() => props.repoOwner?.trim() || splitRepoFullName(props.repoFullName)?.owner || '')
const resolvedUrl = computed(() => resolveRepoAvatarUrl(owner.value, props.avatarUrl))

watch(resolvedUrl, () => {
  failed.value = false
})
</script>

<template>
  <img
    v-if="resolvedUrl && !failed"
    :src="resolvedUrl"
    alt=""
    aria-hidden="true"
    class="rounded-full bg-neutral-100 shrink-0 h-3.5 w-3.5 ring-1 ring-black/8 object-cover dark:bg-neutral-800 dark:ring-white/10"
    loading="lazy"
    decoding="async"
    @error="failed = true"
  >
  <span
    v-else
    aria-hidden="true"
    class="text-neutral-500 rounded-full bg-neutral-100 flex shrink-0 h-3.5 w-3.5 items-center justify-center dark:text-neutral-400 dark:bg-neutral-800"
  >
    <span class="i-octicon-repo-16 text-[9px]" />
  </span>
</template>
