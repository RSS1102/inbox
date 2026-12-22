<script setup lang="ts">
import type { NotificationCategory, RepoGroup } from '../../shared/types'
import type { RepoBadgeColumn } from '../utils/categories'
import { computed } from 'vue'
import { BADGE_CATEGORIES, NOTIFICATION_CATEGORIES, NOTIFICATION_CATEGORIES_BY_ID } from '../utils/categories'

interface Props {
  group: RepoGroup
  highlighted?: boolean
  columns?: readonly RepoBadgeColumn[]
}

interface BadgeSlot {
  id: NotificationCategory
  count: number
  icon: string
  iconClass: string
  groupHoverIconClass: string
  widthClass?: string
}

const props = defineProps<Props>()

function formatCount(count: number, singular: string, plural: string): string {
  return count === 1
    ? `${count} ${singular}`
    : `${count} ${plural}`
}

function getSlotWidthClass(maxCount: number): string {
  if (maxCount >= 1000)
    return 'w-[36px]'
  if (maxCount >= 100)
    return 'w-[30px]'
  if (maxCount >= 10)
    return 'w-[24px]'
  return 'w-[18px]'
}

const totalCount = computed(() => props.group.items.length)

const slots = computed<BadgeSlot[]>(() => {
  const counts = props.group.categoryCounts
  const result: BadgeSlot[] = []

  if (props.columns) {
    for (let i = 0; i < props.columns.length; i++) {
      const column = props.columns[i]
      const category = NOTIFICATION_CATEGORIES_BY_ID.get(column.id)
      if (!category)
        continue
      result.push({
        id: category.id,
        count: counts[category.id],
        icon: category.icon,
        iconClass: category.iconClass,
        groupHoverIconClass: category.groupHoverIconClass,
        widthClass: getSlotWidthClass(column.maxCount),
      })
    }
    return result
  }

  for (let i = 0; i < BADGE_CATEGORIES.length; i++) {
    const category = BADGE_CATEGORIES[i]
    const count = counts[category.id]
    if (count > 0) {
      result.push({
        id: category.id,
        count,
        icon: category.icon,
        iconClass: category.iconClass,
        groupHoverIconClass: category.groupHoverIconClass,
      })
    }
  }
  return result
})

const tooltip = computed(() => {
  const counts = props.group.categoryCounts
  const parts: string[] = []
  for (let i = 0; i < NOTIFICATION_CATEGORIES.length; i++) {
    const category = NOTIFICATION_CATEGORIES[i]
    const count = counts[category.id]
    if (count > 0)
      parts.push(formatCount(count, category.singular, category.plural))
  }
  if (parts.length === 0)
    return '0 notifications'
  if (parts.length === 1)
    return parts[0]
  return `${parts.join(', ')} (${totalCount.value} total)`
})
</script>

<template>
  <span
    class="font-condensed-nums text-[10.5px] leading-none font-medium inline-flex shrink-0 transition-colors items-center"
    :class="highlighted
      ? 'text-neutral-900 dark:text-neutral-100'
      : 'text-neutral-500 group-hover:text-neutral-800 dark:text-neutral-400 dark:group-hover:text-neutral-100'"
    :title="tooltip"
    :aria-label="tooltip"
  >
    <template v-if="totalCount > 0 && slots.length > 0">
      <span class="gap-2 hidden items-center @[340px]:inline-flex">
        <span
          v-for="slot in slots"
          :key="slot.id"
          class="inline-flex shrink-0 gap-[2px] whitespace-nowrap transition-colors items-center"
          :class="[
            slot.widthClass,
            slot.count > 0 ? (highlighted ? slot.iconClass : slot.groupHoverIconClass) : undefined,
          ]"
          :aria-hidden="slot.count === 0 ? 'true' : undefined"
        >
          <template v-if="slot.count > 0">
            <span
              class="shrink-0 h-[10px] w-[10px]"
              :class="slot.icon"
              aria-hidden="true"
            />
            <span>{{ slot.count }}</span>
          </template>
        </span>
      </span>
      <span class="@[340px]:hidden">
        {{ totalCount }}
      </span>
    </template>
    <span v-else>{{ totalCount }}</span>
  </span>
</template>
