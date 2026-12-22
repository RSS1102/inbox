// @env browser
import type { ComputedRef, Ref } from 'vue'
import { computed, nextTick, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'

const VIRTUAL_LIST_THRESHOLD = 60
const DEFAULT_ITEM_HEIGHT = 60
const DEFAULT_OVERSCAN = 10

export interface VirtualWindow {
  startIndex: number
  endIndex: number
  topPadding: number
  bottomPadding: number
  totalHeight: number
}

export function computeVirtualWindow(options: {
  offsets: number[]
  totalHeight: number
  scrollTop: number
  viewportHeight: number
  overscan?: number
}): VirtualWindow {
  const { offsets, totalHeight, scrollTop, viewportHeight } = options
  const count = offsets.length - 1
  if (count <= 0) {
    return {
      startIndex: 0,
      endIndex: 0,
      topPadding: 0,
      bottomPadding: 0,
      totalHeight: 0,
    }
  }

  const overscan = options.overscan ?? DEFAULT_OVERSCAN
  const clampedTop = Math.max(0, scrollTop)
  const visibleBottom = clampedTop + Math.max(viewportHeight, DEFAULT_ITEM_HEIGHT)

  // Binary search for first item whose bottom > clampedTop
  let low = 0
  let high = count - 1
  while (low < high) {
    const mid = (low + high) >>> 1
    if (offsets[mid + 1] <= clampedTop)
      low = mid + 1
    else
      high = mid
  }
  const firstVisible = low

  // Find last item whose top < visibleBottom
  let end = firstVisible
  while (end < count && offsets[end] < visibleBottom)
    end++

  const startIndex = Math.max(0, firstVisible - overscan)
  const endIndex = Math.min(count, end + overscan)

  return {
    startIndex,
    endIndex,
    topPadding: offsets[startIndex],
    bottomPadding: Math.max(0, totalHeight - offsets[endIndex]),
    totalHeight,
  }
}

export function useVirtualList<T extends { id: string }>(options: {
  items: ComputedRef<T[]>
  scrollElement: Readonly<Ref<HTMLDivElement | null>>
  headerOffset?: () => number
  estimateHeight?: number
  overscan?: number
}) {
  const estimateHeight = options.estimateHeight ?? DEFAULT_ITEM_HEIGHT
  const overscan = options.overscan ?? DEFAULT_OVERSCAN
  const scrollTop = shallowRef(0)
  const viewportHeight = shallowRef(600)
  const heightVersion = shallowRef(0)
  const measuredHeights = new Map<string, number>()

  let rafId: number | null = null
  let resizeObserver: ResizeObserver | null = null

  const isVirtualized = computed(() => options.items.value.length > VIRTUAL_LIST_THRESHOLD)

  const layout = computed(() => {
    void heightVersion.value
    const list = options.items.value
    const offsets = Array.from<number>({ length: list.length + 1 })
    let y = 0
    for (let i = 0; i < list.length; i++) {
      offsets[i] = y
      y += measuredHeights.get(list[i].id) ?? estimateHeight
    }
    offsets[list.length] = y
    return { offsets, totalHeight: y }
  })

  const virtualWindow = computed<VirtualWindow>(() => {
    const list = options.items.value
    if (!isVirtualized.value) {
      return {
        startIndex: 0,
        endIndex: list.length,
        topPadding: 0,
        bottomPadding: 0,
        totalHeight: layout.value.totalHeight,
      }
    }
    const headerHeight = options.headerOffset?.() ?? 0
    return computeVirtualWindow({
      offsets: layout.value.offsets,
      totalHeight: layout.value.totalHeight,
      scrollTop: Math.max(0, scrollTop.value - headerHeight),
      viewportHeight: viewportHeight.value,
      overscan,
    })
  })

  const visibleSlice = computed<T[]>(() => {
    const list = options.items.value
    if (!isVirtualized.value)
      return list
    const { startIndex, endIndex } = virtualWindow.value
    return list.slice(startIndex, endIndex)
  })

  function syncViewportHeight(): void {
    const el = options.scrollElement.value
    if (el)
      viewportHeight.value = el.clientHeight || 600
  }

  function onScroll(): void {
    if (rafId !== null)
      return
    rafId = requestAnimationFrame(() => {
      rafId = null
      const el = options.scrollElement.value
      if (el)
        scrollTop.value = el.scrollTop
    })
  }

  function measureItem(id: string, el: HTMLElement | null): void {
    if (!el || !isVirtualized.value)
      return
    const height = Math.round(el.getBoundingClientRect().height)
    if (height > 0 && measuredHeights.get(id) !== height) {
      measuredHeights.set(id, height)
      heightVersion.value++
    }
  }

  async function scrollToId(id: string | null): Promise<void> {
    if (!id)
      return
    const el = options.scrollElement.value
    if (!el)
      return

    const list = options.items.value
    const index = list.findIndex(item => item.id === id)
    if (index === -1)
      return

    const headerHeight = options.headerOffset?.() ?? 0
    if (isVirtualized.value) {
      const { offsets } = layout.value
      const itemTop = offsets[index] + headerHeight
      const itemBottom = offsets[index + 1] + headerHeight
      const viewTop = el.scrollTop + headerHeight
      const viewBottom = el.scrollTop + el.clientHeight
      if (itemTop < viewTop)
        el.scrollTop = Math.max(0, itemTop - headerHeight)
      else if (itemBottom > viewBottom)
        el.scrollTop = Math.max(0, itemBottom - el.clientHeight)
      scrollTop.value = el.scrollTop
    }

    await nextTick()
    const rowEl = el.querySelector<HTMLElement>(`[data-notification-id="${CSS.escape(id)}"]`)
    rowEl?.scrollIntoView({ block: 'nearest' })
  }

  watch(options.items, (nextItems) => {
    if (measuredHeights.size > nextItems.length * 2 + 200) {
      const validIds = new Set(nextItems.map(item => item.id))
      for (const key of measuredHeights.keys()) {
        if (!validIds.has(key))
          measuredHeights.delete(key)
      }
    }
  })

  onMounted(() => {
    syncViewportHeight()
    const el = options.scrollElement.value
    if (el && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => syncViewportHeight())
      resizeObserver.observe(el)
    }
  })

  onBeforeUnmount(() => {
    if (rafId !== null)
      cancelAnimationFrame(rafId)
    resizeObserver?.disconnect()
  })

  return {
    isVirtualized,
    virtualWindow,
    visibleSlice,
    onScroll,
    measureItem,
    scrollToId,
  }
}
