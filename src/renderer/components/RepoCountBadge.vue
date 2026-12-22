<script setup lang="ts">
import type { NotificationCategory, RepoGroup } from '../../shared/types'
import { computed } from 'vue'
import { NOTIFICATION_CATEGORIES } from '../utils/categories'

interface Props {
  group: RepoGroup
  highlighted?: boolean
}

interface CountSegment {
  id: NotificationCategory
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
  const counts = props.group.categoryCounts
  const result: CountSegment[] = []
  for (let i = 0; i < NOTIFICATION_CATEGORIES.length; i++) {
    const category = NOTIFICATION_CATEGORIES[i]
    const count = counts[category.id]
    if (count > 0) {
      result.push({
        id: category.id,
        count,
        icon: category.icon,
        iconClass: category.iconClass,
        label: formatCount(count, category.singular, category.plural),
      })
    }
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
    class="text-[11px] leading-none font-medium inline-flex shrink-0 gap-1.5 items-center tabular-nums"
    :class="highlighted
      ? 'text-neutral-900 dark:text-neutral-100'
      : 'text-neutral-600 dark:text-neutral-400'"
    :title="tooltip"
    :aria-label="tooltip"
  >
    <template v-if="segments.length > 0">
      <span
        v-for="segment in segments"
        :key="segment.id"
        class="inline-flex gap-0.5 items-center"
      >
        <span
          class="text-[11.5px] shrink-0"
          :class="[segment.icon, segment.iconClass]"
          aria-hidden="true"
        />
        <span>{{ segment.count }}</span>
      </span>
    </template>
    <span v-else>0</span>
  </span>
</template>
