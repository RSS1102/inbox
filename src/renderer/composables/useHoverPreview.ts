// @env browser
import type { Ref } from 'vue'
import type { HoverPreviewAnchor, NotificationItem } from '../../shared/types'
import { onBeforeUnmount, onMounted, toRaw, watch } from 'vue'
import { HoverIntentController } from '../../shared/hover-preview'

export interface UseHoverPreviewOptions {
  sidebarWidth: Ref<number>
  disabled: Ref<boolean>
}

function toPlainNotificationItem(item: NotificationItem): NotificationItem {
  const raw = toRaw(item)
  return {
    ...raw,
    enrichment: raw.enrichment
      ? {
          ...toRaw(raw.enrichment),
          author: raw.enrichment.author
            ? {
                ...toRaw(raw.enrichment.author),
              }
            : undefined,
          participants: raw.enrichment.participants?.map(p => ({
            ...toRaw(p),
          })),
          labels: raw.enrichment.labels?.map(l => ({
            ...toRaw(l),
          })),
          reactions: raw.enrichment.reactions
            ? {
                ...toRaw(raw.enrichment.reactions),
              }
            : undefined,
          fetchedOptionalFields: raw.enrichment.fetchedOptionalFields
            ? [
                ...toRaw(raw.enrichment.fetchedOptionalFields),
              ]
            : undefined,
        }
      : undefined,
    dryRunMatch: raw.dryRunMatch
      ? {
          ...toRaw(raw.dryRunMatch),
        }
      : undefined,
  }
}

export function useHoverPreview(options: UseHoverPreviewOptions) {
  let pendingAnchor: HoverPreviewAnchor | null = null

  const controller = new HoverIntentController<NotificationItem>({
    onShow: (item, sessionId) => {
      const anchor = pendingAnchor
      if (!anchor)
        return
      void window.api.showHoverPreview({ item, anchor }).then((status) => {
        if (!controller.isSessionActive(sessionId, item.id))
          return
        if (status === 'needs-fetch')
          controller.scheduleFetch(item, sessionId)
      }).catch(() => {})
    },
    onFetchIntent: (item, sessionId) => {
      void window.api.fetchNotificationSummary(item.id).then((summary) => {
        if (!controller.isSessionActive(sessionId, item.id))
          return
        void window.api.updateHoverPreviewSummary(item.id, summary).catch(() => {})
      }).catch(() => {
        if (!controller.isSessionActive(sessionId, item.id))
          return
        void window.api.updateHoverPreviewSummary(item.id, null).catch(() => {})
      })
    },
    onHide: () => {
      pendingAnchor = null
      void window.api.hideHoverPreview().catch(() => {})
    },
  })

  function hideHoverPreview(): void {
    controller.hideImmediately()
  }

  function onRowHoverStart(item: NotificationItem, rowEl: HTMLElement): void {
    if (options.disabled.value)
      return

    const rect = rowEl.getBoundingClientRect()
    pendingAnchor = {
      rowTop: rect.top,
      rowHeight: rect.height,
      sidebarWidth: options.sidebarWidth.value,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    }
    controller.enter(toPlainNotificationItem(item), false)
  }

  function onRowHoverEnd(itemId: string): void {
    controller.leaveRow(itemId)
  }

  watch(options.disabled, (isDisabled) => {
    if (isDisabled)
      hideHoverPreview()
  })

  onMounted(() => {
    window.addEventListener('blur', hideHoverPreview)
    window.addEventListener('resize', hideHoverPreview)
  })

  onBeforeUnmount(() => {
    window.removeEventListener('blur', hideHoverPreview)
    window.removeEventListener('resize', hideHoverPreview)
    hideHoverPreview()
  })

  return {
    onRowHoverStart,
    onRowHoverEnd,
    hideHoverPreview,
  }
}
