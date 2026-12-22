<script setup lang="ts">
import { computed } from 'vue'

interface Props {
  id?: string
  modelValue: boolean
  disabled?: boolean
  ariaLabel?: string
  size?: 'sm' | 'md'
  decorative?: boolean
}

interface Emits {
  (e: 'update:modelValue', value: boolean): void
}

const props = withDefaults(defineProps<Props>(), {
  size: 'md',
  decorative: false,
})
const emit = defineEmits<Emits>()

const trackSizeClass = computed(() => {
  return props.size === 'sm'
    ? 'h-4 w-7'
    : 'h-5 w-9'
})

const thumbSizeClass = computed(() => {
  return props.size === 'sm'
    ? 'h-3 w-3'
    : 'h-4 w-4'
})

const thumbTranslateClass = computed(() => {
  if (!props.modelValue)
    return 'translate-x-0'
  return props.size === 'sm'
    ? 'translate-x-3'
    : 'translate-x-4'
})

function toggle(): void {
  if (props.disabled)
    return
  emit('update:modelValue', !props.modelValue)
}
</script>

<template>
  <component
    :is="decorative ? 'span' : 'button'"
    :id="decorative ? undefined : id"
    :type="decorative ? undefined : 'button'"
    :role="decorative ? undefined : 'switch'"
    :aria-checked="decorative ? undefined : modelValue"
    :aria-label="decorative ? undefined : ariaLabel"
    :aria-hidden="decorative ? true : undefined"
    :disabled="decorative ? undefined : disabled"
    class="p-0.5 border-0 rounded-full inline-flex shrink-0 transition-colors duration-150 items-center relative"
    :class="[
      trackSizeClass,
      decorative
        ? ''
        : 'cursor-pointer focus-visible:outline-none disabled:opacity-45 disabled:cursor-not-allowed focus-visible:ring-2 focus-visible:ring-sky-500/70 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-neutral-900',
      modelValue
        ? 'bg-sky-600 dark:bg-sky-500'
        : 'bg-neutral-300 dark:bg-neutral-700',
    ]"
    @click="decorative ? undefined : toggle()"
  >
    <span
      aria-hidden="true"
      class="rounded-full bg-white block pointer-events-none shadow-xs transition-transform duration-150 ease-out"
      :class="[thumbSizeClass, thumbTranslateClass]"
    />
  </component>
</template>
