<script setup lang="ts">
import type { RowDisplayField, RowDisplaySettings } from '../../shared/types'
import { computed, nextTick, onBeforeUnmount, shallowRef, useTemplateRef, watch } from 'vue'
import {
  countEnabledRowDisplayFields,
  DEFAULT_ROW_DISPLAY_SETTINGS,
  ROW_DISPLAY_OPTIONS,
} from '../../shared/row-display'

interface Props {
  rowDisplay: RowDisplaySettings
}

interface Emits {
  (e: 'update', next: RowDisplaySettings): void
  (e: 'openChange', open: boolean): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

const MENU_ID = 'row-display-menu'
const MENU_ITEM_SELECTOR = '[role="menuitemcheckbox"], [role="menuitem"]'

const rootRef = useTemplateRef<HTMLDivElement>('rootRef')
const triggerRef = useTemplateRef<HTMLButtonElement>('triggerRef')
const menuRef = useTemplateRef<HTMLDivElement>('menuRef')
const open = shallowRef(false)

const enabledCount = computed(() => countEnabledRowDisplayFields(props.rowDisplay))

const triggerLabel = computed(() => {
  return enabledCount.value > 0
    ? `Row display options (${enabledCount.value} enabled)`
    : 'Row display options'
})

function getMenuItems(): HTMLButtonElement[] {
  const menu = menuRef.value
  if (!menu)
    return []
  return Array.from(menu.querySelectorAll<HTMLButtonElement>(MENU_ITEM_SELECTOR))
}

function focusItemAt(index: number): void {
  const items = getMenuItems()
  if (items.length === 0)
    return
  const clamped = ((index % items.length) + items.length) % items.length
  items[clamped]?.focus()
}

function setOpen(next: boolean, restoreFocus = false): void {
  if (open.value === next)
    return
  open.value = next
  emit('openChange', next)
  if (!next && restoreFocus)
    triggerRef.value?.focus()
}

function toggleMenu(): void {
  setOpen(!open.value)
}

function openAndFocus(edge: 'first' | 'last'): void {
  setOpen(true)
  void nextTick(() => {
    const items = getMenuItems()
    if (items.length === 0)
      return
    const targetIndex = edge === 'first'
      ? 0
      : items.length - 1
    items[targetIndex]?.focus()
  })
}

function toggleField(key: RowDisplayField): void {
  emit('update', {
    ...props.rowDisplay,
    [key]: !props.rowDisplay[key],
  })
}

function resetAll(): void {
  emit('update', { ...DEFAULT_ROW_DISPLAY_SETTINGS })
  void nextTick(() => {
    focusItemAt(0)
  })
}

function onTriggerKeyDown(event: KeyboardEvent): void {
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    event.stopPropagation()
    openAndFocus('first')
  }
  else if (event.key === 'ArrowUp') {
    event.preventDefault()
    event.stopPropagation()
    openAndFocus('last')
  }
}

function onMenuKeyDown(event: KeyboardEvent): void {
  const items = getMenuItems()
  const active = document.activeElement instanceof HTMLButtonElement
    ? items.indexOf(document.activeElement)
    : -1

  if (event.key === 'ArrowDown') {
    event.preventDefault()
    event.stopPropagation()
    focusItemAt(active === -1
      ? 0
      : active + 1)
  }
  else if (event.key === 'ArrowUp') {
    event.preventDefault()
    event.stopPropagation()
    focusItemAt(active === -1
      ? items.length - 1
      : active - 1)
  }
  else if (event.key === 'Home') {
    event.preventDefault()
    event.stopPropagation()
    focusItemAt(0)
  }
  else if (event.key === 'End') {
    event.preventDefault()
    event.stopPropagation()
    focusItemAt(items.length - 1)
  }
  else if (event.key === 'Tab') {
    setOpen(false)
  }
  else if (event.key === 'Enter' || event.key === ' ') {
    event.stopPropagation()
  }
}

function onDocumentPointerDown(event: PointerEvent): void {
  const target = event.target
  if (target instanceof Node && rootRef.value?.contains(target))
    return
  setOpen(false)
}

function onDocumentKeyDown(event: KeyboardEvent): void {
  if (event.key !== 'Escape')
    return
  event.preventDefault()
  event.stopPropagation()
  setOpen(false, true)
}

function onWindowBlur(): void {
  setOpen(false)
}

function detachGlobalListeners(): void {
  document.removeEventListener('pointerdown', onDocumentPointerDown, true)
  document.removeEventListener('keydown', onDocumentKeyDown, true)
  window.removeEventListener('blur', onWindowBlur)
}

watch(open, (isOpen) => {
  if (isOpen) {
    document.addEventListener('pointerdown', onDocumentPointerDown, true)
    document.addEventListener('keydown', onDocumentKeyDown, true)
    window.addEventListener('blur', onWindowBlur)
  }
  else {
    detachGlobalListeners()
  }
})

onBeforeUnmount(() => {
  detachGlobalListeners()
})
</script>

<template>
  <div ref="rootRef" class="shrink-0 relative">
    <button
      ref="triggerRef"
      type="button"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-controls="MENU_ID"
      :aria-label="triggerLabel"
      :title="triggerLabel"
      class="px-1.5 border rounded-md inline-flex gap-1 h-[26px] cursor-pointer transition-colors items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/70"
      :class="open || enabledCount > 0
        ? 'border-sky-500/45 bg-sky-500/10 text-sky-700 hover:bg-sky-500/15 dark:border-sky-400/40 dark:bg-sky-400/12 dark:text-sky-300 dark:hover:bg-sky-400/20'
        : 'panel-border bg-white text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 dark:bg-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100'"
      @click="toggleMenu"
      @keydown="onTriggerKeyDown"
    >
      <span class="i-lucide-eye text-xs shrink-0" aria-hidden="true" />
      <span
        v-if="enabledCount > 0"
        class="text-[10px] leading-none font-semibold tabular-nums"
      >
        {{ enabledCount }}
      </span>
    </button>

    <div
      v-if="open"
      :id="MENU_ID"
      ref="menuRef"
      role="menu"
      aria-label="Row display options"
      class="mt-1.5 border panel-border rounded-lg bg-white max-w-[calc(100cqi-2rem)] w-[236px] shadow-lg right-0 top-full absolute z-30 overflow-hidden dark:bg-[#161b22]"
      @keydown="onMenuKeyDown"
    >
      <div class="px-2.5 py-1.5 border-b panel-border bg-neutral-50/80 flex gap-2 items-center justify-between dark:bg-[#0d1117]/80">
        <span class="text-[11px] text-neutral-700 font-semibold dark:text-neutral-200">
          Row display
        </span>
        <button
          v-if="enabledCount > 0"
          type="button"
          role="menuitem"
          class="text-[10.5px] text-neutral-600 font-medium px-1.5 py-0.5 border-0 rounded bg-transparent inline-flex gap-1 cursor-pointer transition-colors items-center dark:text-neutral-400 hover:text-neutral-900 focus-visible:outline-none hover:bg-neutral-200/70 focus-visible:ring-2 focus-visible:ring-sky-500/70 dark:hover:text-neutral-100 dark:hover:bg-neutral-800"
          @click="resetAll"
        >
          <span class="i-lucide-rotate-ccw text-[10px]" aria-hidden="true" />
          Reset
        </button>
      </div>

      <div class="p-1 max-h-[min(360px,calc(100vh-110px))] overflow-y-auto space-y-0.5">
        <button
          v-for="option in ROW_DISPLAY_OPTIONS"
          :key="option.key"
          type="button"
          role="menuitemcheckbox"
          :aria-checked="rowDisplay[option.key]"
          class="px-2 py-1.25 text-left border-0 rounded-md bg-transparent flex gap-2 w-full cursor-pointer transition-colors items-center focus-visible:outline-none focus-visible:bg-neutral-100 hover:bg-neutral-100 focus-visible:ring-2 focus-visible:ring-sky-500/70 dark:focus-visible:bg-neutral-800/80 dark:hover:bg-neutral-800/80"
          @click="toggleField(option.key)"
        >
          <span
            class="text-xs shrink-0"
            :class="[
              option.icon,
              rowDisplay[option.key]
                ? 'text-sky-600 dark:text-sky-400'
                : 'text-neutral-500 dark:text-neutral-400',
            ]"
            aria-hidden="true"
          />

          <span class="flex-1 min-w-0">
            <span class="text-[11.5px] text-neutral-800 leading-tight font-medium block truncate dark:text-neutral-100">
              {{ option.label }}
            </span>
            <span class="text-[10px] text-neutral-500 leading-tight block truncate dark:text-neutral-400">
              {{ option.description }}
            </span>
          </span>

          <span
            aria-hidden="true"
            class="border rounded flex shrink-0 h-3.5 w-3.5 transition-colors items-center justify-center"
            :class="rowDisplay[option.key]
              ? 'border-sky-600 bg-sky-600 text-white dark:border-sky-500 dark:bg-sky-500'
              : 'border-neutral-300 bg-white dark:border-neutral-600 dark:bg-neutral-900'"
          >
            <span
              v-if="rowDisplay[option.key]"
              class="i-lucide-check text-[10px]"
            />
          </span>
        </button>
      </div>
    </div>
  </div>
</template>
