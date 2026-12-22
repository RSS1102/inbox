<script setup lang="ts">
interface Props {
  id?: string
  modelValue: boolean
  disabled?: boolean
  ariaLabel?: string
}

interface Emits {
  (e: 'update:modelValue', value: boolean): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

function toggle(): void {
  if (props.disabled)
    return
  emit('update:modelValue', !props.modelValue)
}
</script>

<template>
  <button
    :id="id"
    type="button"
    role="switch"
    :aria-checked="modelValue"
    :aria-label="ariaLabel"
    :disabled="disabled"
    class="p-0.5 border-0 rounded-full inline-flex shrink-0 h-5 w-9 cursor-pointer transition-colors duration-150 items-center relative focus-visible:outline-none disabled:opacity-45 disabled:cursor-not-allowed focus-visible:ring-2 focus-visible:ring-sky-500/70 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-[#161b22]"
    :class="modelValue
      ? 'bg-sky-600 dark:bg-sky-500'
      : 'bg-neutral-300 dark:bg-neutral-700'"
    @click="toggle"
  >
    <span
      aria-hidden="true"
      class="rounded-full bg-white h-4 w-4 block pointer-events-none shadow-xs transition-transform duration-150 ease-out"
      :class="modelValue ? 'translate-x-4' : 'translate-x-0'"
    />
  </button>
</template>
