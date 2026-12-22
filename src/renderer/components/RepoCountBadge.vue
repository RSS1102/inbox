<script setup lang="ts">
import type { RepoGroup } from '../../shared/types'
import { computed } from 'vue'

interface Props {
  group: RepoGroup
  highlighted?: boolean
}

interface CountSegment {
  key: 'pr' | 'issue' | 'other'
  count: number
  icon: string
  iconClass: string
  label: string
}

const props = defineProps<Props>()

function formatCount(count: number, singular: string, plural: string): string {
  return count === 1
    ? `${count} ${singular}`
    : `${count} ${plural}`
}

const segments = computed<CountSegment[]>(() => {
  const { prCount, issueCount, otherCount } = props.group
  const result: CountSegment[] = []
  if (prCount > 0) {
    result.push({
      key: 'pr',
      count: prCount,
      icon: 'i-octicon-git-pull-request-16',
      iconClass: 'text-emerald-600/90 dark:text-emerald-400/90',
      label: formatCount(prCount, 'PR', 'PRs'),
    })
  }
  if (issueCount > 0) {
    result.push({
      key: 'issue',
      count: issueCount,
      icon: 'i-octicon-issue-opened-16',
      iconClass: 'text-sky-600/90 dark:text-sky-400/90',
      label: formatCount(issueCount, 'issue', 'issues'),
    })
  }
  if (otherCount > 0) {
    result.push({
      key: 'other',
      count: otherCount,
      icon: 'i-octicon-kebab-horizontal-16',
      iconClass: 'text-neutral-500 dark:text-neutral-400',
      label: formatCount(otherCount, 'other', 'others'),
    })
  }
  return result
})

const tooltip = computed(() => {
  const list = segments.value
  if (list.length === 0)
    return '0 notifications'
  if (list.length === 1)
    return list[0].label
  return `${list.map(s => s.label).join(', ')} (${props.group.items.length} total)`
})
</script>

<template>
  <span
    class="text-[11px] leading-none font-medium px-2 py-1 rounded-full inline-flex shrink-0 gap-1.5 items-center tabular-nums"
    :class="highlighted
      ? 'bg-neutral-300/75 text-neutral-900 dark:bg-neutral-700/90 dark:text-neutral-100'
      : 'bg-neutral-200/70 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300'"
    :title="tooltip"
    :aria-label="tooltip"
  >
    <template v-if="segments.length > 0">
      <span
        v-for="segment in segments"
        :key="segment.key"
        class="inline-flex gap-0.5 items-center"
      >
        <span
          class="text-[11px] shrink-0"
          :class="[segment.icon, segment.iconClass]"
          aria-hidden="true"
        />
        <span>{{ segment.count }}</span>
      </span>
    </template>
    <span v-else>0</span>
  </span>
</template>
