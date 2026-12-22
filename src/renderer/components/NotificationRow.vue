<script setup lang="ts">
import type { AppSettings, NotificationItem, NotificationReason, ReactionCounts } from '../../shared/types'
import { computed } from 'vue'
import { REACTION_EMOJI, REASON_META } from '../../shared/constants'
import { formatRelativeTime } from '../../shared/filter'
import { resolveSubjectNumber } from '../../shared/url'
import RepoAvatar from './RepoAvatar.vue'

interface Props {
  item: NotificationItem
  selected: boolean
  settings: AppSettings
  hideRepo?: boolean
}

interface Emits {
  (e: 'select', item: NotificationItem): void
  (e: 'markDone', id: string): void
  (e: 'unsubscribe', id: string): void
  (e: 'togglePin', id: string): void
  (e: 'contextmenu', item: NotificationItem, event: MouseEvent): void
  (e: 'hoverStart', item: NotificationItem, el: HTMLElement): void
  (e: 'hoverEnd', id: string): void
  (e: 'hoverCancel'): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

const REASON_BADGE_CLASSES: Record<NotificationReason, string> = {
  review_requested: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
  approval_requested: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
  access_requested: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
  mention: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  team_mention: 'bg-teal-500/12 text-teal-700 dark:text-teal-300',
  assigned: 'bg-sky-500/12 text-sky-700 dark:text-sky-300',
  author: 'bg-violet-500/12 text-violet-700 dark:text-violet-300',
  comment: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-300',
  review_submitted: 'bg-purple-500/12 text-purple-700 dark:text-purple-300',
  security_alert: 'bg-red-500/12 text-red-700 dark:text-red-300',
  merge_blocked: 'bg-rose-500/12 text-rose-700 dark:text-rose-300',
  ci_activity: 'bg-orange-500/12 text-orange-700 dark:text-orange-300',
  state_change: 'bg-fuchsia-500/12 text-fuchsia-700 dark:text-fuchsia-300',
  invitation: 'bg-blue-500/12 text-blue-700 dark:text-blue-300',
  starred: 'bg-yellow-500/12 text-yellow-800 dark:text-yellow-300',
  manual: 'bg-neutral-500/12 text-neutral-600 dark:text-neutral-300',
  followed: 'bg-neutral-500/12 text-neutral-600 dark:text-neutral-300',
  subscribed: '',
  unknown: 'bg-neutral-500/12 text-neutral-600 dark:text-neutral-300',
}

const stateIcon = computed(() => {
  const kind = props.item.subjectKind
  const state = props.item.enrichment?.state ?? 'unknown'

  if (kind === 'pull_request') {
    if (state === 'merged')
      return { icon: 'i-octicon-git-merge-16', color: 'text-purple-600 dark:text-purple-400' }
    if (state === 'closed')
      return { icon: 'i-octicon-git-pull-request-closed-16', color: 'text-red-600 dark:text-red-400' }
    if (state === 'draft')
      return { icon: 'i-octicon-git-pull-request-draft-16', color: 'text-neutral-500 dark:text-neutral-400' }
    return { icon: 'i-octicon-git-pull-request-16', color: 'text-emerald-600 dark:text-emerald-400' }
  }
  if (kind === 'issue') {
    if (state === 'closed')
      return { icon: 'i-octicon-issue-closed-16', color: 'text-purple-600 dark:text-purple-400' }
    return { icon: 'i-octicon-issue-opened-16', color: 'text-emerald-600 dark:text-emerald-400' }
  }
  if (kind === 'discussion') {
    return {
      icon: 'i-octicon-comment-discussion-16',
      color: state === 'closed'
        ? 'text-neutral-500 dark:text-neutral-400'
        : 'text-emerald-600 dark:text-emerald-400',
    }
  }
  if (kind === 'release')
    return { icon: 'i-octicon-tag-16', color: 'text-sky-600 dark:text-sky-400' }
  if (kind === 'commit')
    return { icon: 'i-octicon-git-commit-16', color: 'text-neutral-500 dark:text-neutral-400' }
  if (kind === 'check_suite')
    return { icon: 'i-octicon-workflow-16', color: 'text-neutral-500 dark:text-neutral-400' }
  if (kind === 'security_alert')
    return { icon: 'i-octicon-shield-16', color: 'text-red-600 dark:text-red-400' }
  return { icon: 'i-octicon-bell-16', color: 'text-neutral-500 dark:text-neutral-400' }
})

const reasonMeta = computed(() => REASON_META[props.item.reason] ?? REASON_META.unknown)
const reasonBadgeClass = computed(() => REASON_BADGE_CLASSES[props.item.reason] ?? REASON_BADGE_CLASSES.unknown)

const REACTION_KEYS = Object.keys(REACTION_EMOJI) as Array<keyof ReactionCounts>

const notableReactions = computed(() => {
  if (!props.settings.showReactions || !props.item.enrichment?.reactions)
    return []
  const reactions = props.item.enrichment.reactions
  const result: Array<{ emoji: string, count: number }> = []
  for (let i = 0; i < REACTION_KEYS.length && result.length < 3; i++) {
    const key = REACTION_KEYS[i]
    const count = reactions[key]
    if (count >= 3)
      result.push({ emoji: REACTION_EMOJI[key], count })
  }
  return result
})

const subjectNumber = computed(() => resolveSubjectNumber(props.item))
const showInlineSubjectNumber = computed(() => Boolean(subjectNumber.value) && (props.hideRepo || !props.settings.hideIssueNumber))
const relativeTime = computed(() => formatRelativeTime(props.item.updatedAt))

const hasLeftMetadata = computed(() => !props.hideRepo || notableReactions.value.length > 0)

const hasStatusBadges = computed(() => {
  return !reasonMeta.value.hidden
    || props.item.pinned
    || Boolean(props.item.dryRunMatch)
})

const hasMetadataRow = computed(() => hasLeftMetadata.value || hasStatusBadges.value)

function onMouseEnter(event: MouseEvent): void {
  const el = event.currentTarget
  if (el instanceof HTMLElement)
    emit('hoverStart', props.item, el)
}

function onContextMenu(event: MouseEvent): void {
  emit('hoverCancel')
  emit('contextmenu', props.item, event)
}
</script>

<template>
  <div
    :data-notification-id="item.id"
    tabindex="0"
    :aria-current="selected ? 'true' : undefined"
    class="group px-4 py-2 border-b border-neutral-200/70 bg-[var(--row-bg)] flex gap-2.5 cursor-pointer transition-colors items-start relative focus-visible:outline-none dark:border-neutral-800/70 focus-visible:ring-2 focus-visible:ring-sky-500/70 focus-visible:ring-inset"
    :class="selected
      ? '[--row-bg:#e0f4fe] dark:[--row-bg:#0b2738]'
      : '[--row-bg:#fff] dark:[--row-bg:#0d1117] hover:[--row-bg:#f7f7f7] focus-within:[--row-bg:#f7f7f7] dark:hover:[--row-bg:#1a1c1f] dark:focus-within:[--row-bg:#1a1c1f]'"
    @mouseenter="onMouseEnter"
    @mouseleave="emit('hoverEnd', item.id)"
    @mousedown="emit('hoverCancel')"
    @contextmenu.prevent.stop="onContextMenu"
    @click="emit('select', item)"
    @keydown.enter.self="emit('select', item)"
    @keydown.space.self.prevent="emit('select', item)"
  >
    <span
      v-if="item.unread"
      aria-hidden="true"
      class="rounded-full bg-sky-500 w-0.75 bottom-1.5 left-0.5 top-1.5 absolute"
    />

    <span
      class="text-sm mt-0.5 shrink-0"
      :class="[stateIcon.icon, stateIcon.color]"
      aria-hidden="true"
    />

    <div class="flex-1 min-w-0">
      <div class="flex gap-1.5 items-start justify-between relative">
        <p
          class="text-[12.5px] leading-snug m-0 break-words line-clamp-2"
          :class="item.unread ? 'font-semibold text-neutral-900 dark:text-neutral-50' : 'text-neutral-800 dark:text-neutral-200'"
        >
          <span>{{ item.title }}</span>
          <span
            v-if="showInlineSubjectNumber"
            class="text-[11px] font-normal ml-1 whitespace-nowrap tabular-nums"
            :class="selected ? 'text-neutral-600 dark:text-neutral-300' : 'text-neutral-500 dark:text-neutral-400'"
          >#{{ subjectNumber }}</span>
        </p>

        <span
          class="text-[11px] mt-0.5 shrink-0 tabular-nums group-focus-within:opacity-0 group-hover:opacity-0"
          :class="selected ? 'text-neutral-600 dark:text-neutral-300' : 'text-neutral-500 dark:text-neutral-400'"
        >
          {{ relativeTime }}
        </span>

        <div class="pl-6 bg-[linear-gradient(to_right,transparent,var(--row-bg)_24px)] opacity-0 flex pointer-events-none items-center right-0 absolute group-focus-within:opacity-100 group-hover:opacity-100 -top-0.5">
          <div
            class="flex gap-0.5 items-center group-focus-within:pointer-events-auto group-hover:pointer-events-auto"
            @click.stop
          >
            <button
              type="button"
              class="icon-btn p-1!"
              title="Unsubscribe & mute"
              aria-label="Unsubscribe and mute"
              @click="emit('unsubscribe', item.id)"
            >
              <span class="i-lucide-bell-off text-xs" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="icon-btn p-1!"
              :class="item.pinned ? 'text-amber-600! dark:text-amber-400!' : ''"
              :title="item.pinned ? 'Unpin' : 'Pin (bypass auto-dismiss)'"
              :aria-label="item.pinned ? 'Unpin notification' : 'Pin notification'"
              :aria-pressed="item.pinned"
              @click="emit('togglePin', item.id)"
            >
              <span class="i-lucide-pin text-xs" aria-hidden="true" />
            </button>
            <button
              type="button"
              class="icon-btn p-1! hover:text-emerald-700! dark:hover:text-emerald-400!"
              title="Mark done (Alt+X)"
              aria-label="Mark done"
              @click="emit('markDone', item.id)"
            >
              <span class="i-lucide-check text-xs" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      <div
        v-if="hasMetadataRow"
        class="text-[11px] text-neutral-600 mt-1 flex gap-1.5 items-center dark:text-neutral-400"
      >
        <div
          v-if="hasLeftMetadata"
          class="flex flex-1 gap-1.5 min-w-0 items-center"
        >
          <span
            v-if="!hideRepo"
            class="flex gap-1.5 min-w-0 items-center"
          >
            <RepoAvatar
              :repo-full-name="item.repoFullName"
              :repo-owner="item.repoOwner"
              :avatar-url="item.repoOwnerAvatarUrl"
            />
            <span class="truncate">{{ item.repoFullName }}</span>
          </span>
          <span
            v-for="reaction in notableReactions"
            :key="reaction.emoji"
            class="text-[10.5px] text-neutral-600 shrink-0 dark:text-neutral-400"
          >
            {{ reaction.emoji }} {{ reaction.count }}
          </span>
        </div>

        <div
          v-if="hasStatusBadges"
          class="ml-auto flex shrink-0 gap-1.5 items-center"
        >
          <span
            v-if="item.pinned"
            class="text-[11px] text-amber-700 leading-tight font-medium px-1.5 py-px rounded bg-amber-500/12 inline-flex gap-0.5 items-center dark:text-amber-300"
          >
            <span class="i-lucide-pin text-[10px]" aria-hidden="true" />
            pinned
          </span>

          <span
            v-if="!reasonMeta.hidden"
            class="text-[11px] leading-tight font-medium px-1.5 py-px rounded"
            :class="reasonBadgeClass"
          >
            {{ reasonMeta.label }}
          </span>

          <span
            v-if="item.dryRunMatch"
            class="text-[11px] text-orange-700 leading-tight font-medium px-1.5 py-px rounded bg-orange-500/15 dark:text-orange-300"
            :title="`Dry-run match: ${item.dryRunMatch.ruleName} (${item.dryRunMatch.action})`"
          >
            noise: {{ item.dryRunMatch.ruleName }}
          </span>
        </div>
      </div>
    </div>
  </div>
</template>
