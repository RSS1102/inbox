// @env browser
import type { ComputedRef, Ref, ShallowRef } from 'vue'
import type { NotificationItem, RepoGroup } from '../../shared/types'
import { onBeforeUnmount, onMounted } from 'vue'

export interface KeyboardNavigationOptions {
  items: ComputedRef<NotificationItem[]>
  selectedId: ShallowRef<string | null>
  canMarkDoneChord?: Readonly<Ref<boolean>>
  isModalOpen: Readonly<Ref<boolean>>
  isRepoListView: ComputedRef<boolean>
  canGoBackToRepos: ComputedRef<boolean>
  repoGroups: ComputedRef<RepoGroup[]>
  highlightedRepo: ComputedRef<string | null>
  onSelect: (item: NotificationItem) => void
  onFocusRepo: (repoFullName: string) => void
  onOpenRepo: (repoFullName: string) => void
  onBackToRepos: () => void
  onMarkDone: (id: string) => void
  onUnsubscribe: (id: string) => void
  onTogglePin: (id: string) => void
  onRefresh: () => void
  onFocusSearch: () => void
  onCloseModal: () => void
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement))
    return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}

function isMarkDoneChord(event: KeyboardEvent): boolean {
  return event.altKey && !event.metaKey && !event.ctrlKey && event.code === 'KeyX'
}

function moveSelection(options: KeyboardNavigationOptions, delta: -1 | 1): void {
  const list = options.items.value
  if (list.length === 0)
    return
  const currentIndex = options.selectedId.value
    ? list.findIndex(item => item.id === options.selectedId.value)
    : -1
  const nextIndex = delta === 1
    ? Math.min(list.length - 1, currentIndex + 1)
    : Math.max(0, currentIndex - 1)
  const target = list[nextIndex]
  if (target)
    options.onSelect(target)
}

function moveRepoSelection(options: KeyboardNavigationOptions, delta: -1 | 1): void {
  const groups = options.repoGroups.value
  if (groups.length === 0)
    return
  const currentIndex = options.highlightedRepo.value
    ? groups.findIndex(group => group.repoFullName === options.highlightedRepo.value)
    : -1
  const nextIndex = delta === 1
    ? Math.min(groups.length - 1, currentIndex + 1)
    : Math.max(0, currentIndex === -1
        ? 0
        : currentIndex - 1)
  const target = groups[nextIndex]
  if (target)
    options.onFocusRepo(target.repoFullName)
}

function handleRepoListKey(event: KeyboardEvent, options: KeyboardNavigationOptions): void {
  if (event.key === 'j' || event.key === 'ArrowDown') {
    event.preventDefault()
    moveRepoSelection(options, 1)
  }
  else if (event.key === 'k' || event.key === 'ArrowUp') {
    event.preventDefault()
    moveRepoSelection(options, -1)
  }
  else if (event.key === 'Enter' || event.key === 'ArrowRight') {
    const targetRepo = options.highlightedRepo.value ?? options.repoGroups.value[0]?.repoFullName
    if (targetRepo) {
      event.preventDefault()
      options.onOpenRepo(targetRepo)
    }
  }
  else if (event.key === 'r') {
    event.preventDefault()
    options.onRefresh()
  }
  else if (event.key === '/') {
    event.preventDefault()
    options.onFocusSearch()
  }
}

function handleSingleKey(event: KeyboardEvent, options: KeyboardNavigationOptions): void {
  const activeId = options.selectedId.value
  if ((event.key === 'Escape' || event.key === 'ArrowLeft') && options.canGoBackToRepos.value) {
    event.preventDefault()
    options.onBackToRepos()
  }
  else if (event.key === 'j' || event.key === 'ArrowDown') {
    event.preventDefault()
    moveSelection(options, 1)
  }
  else if (event.key === 'k' || event.key === 'ArrowUp') {
    event.preventDefault()
    moveSelection(options, -1)
  }
  else if ((event.key === 'e' || event.key === 'x') && activeId) {
    event.preventDefault()
    options.onMarkDone(activeId)
  }
  else if (event.key === 'm' && activeId) {
    event.preventDefault()
    options.onUnsubscribe(activeId)
  }
  else if (event.key === 's' && activeId) {
    event.preventDefault()
    options.onTogglePin(activeId)
  }
  else if (event.key === 'r') {
    event.preventDefault()
    options.onRefresh()
  }
  else if (event.key === '/') {
    event.preventDefault()
    options.onFocusSearch()
  }
}

export function useKeyboard(options: KeyboardNavigationOptions): void {
  function handleKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && options.isModalOpen.value) {
      event.preventDefault()
      options.onCloseModal()
      return
    }
    if (options.isModalOpen.value)
      return

    if (isMarkDoneChord(event)) {
      if (options.selectedId.value && (options.canMarkDoneChord?.value ?? true)) {
        event.preventDefault()
        options.onMarkDone(options.selectedId.value)
      }
      return
    }

    if (isEditableElement(event.target) || event.metaKey || event.ctrlKey || event.altKey)
      return

    if (options.isRepoListView.value) {
      handleRepoListKey(event, options)
      return
    }

    handleSingleKey(event, options)
  }

  onMounted(() => {
    window.addEventListener('keydown', handleKeyDown)
  })

  onBeforeUnmount(() => {
    window.removeEventListener('keydown', handleKeyDown)
  })
}
