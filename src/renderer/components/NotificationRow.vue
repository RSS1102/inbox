<script setup lang="ts">
import type {
  AppSettings,
  AuthorAssociation,
  CiRollupState,
  NotificationItem,
  NotificationReason,
  ReactionCounts,
  ReviewDecision,
} from '../../shared/types'
import { computed, shallowRef, watch } from 'vue'
import { REACTION_EMOJI, REASON_META } from '../../shared/constants'
import { formatRelativeTime } from '../../shared/filter'
import { formatLabelColors } from '../../shared/hover-preview'
import { resolveSubjectNumber } from '../../shared/url'
import RepoAvatar from './RepoAvatar.vue'

interface Props {
  item: NotificationItem
  selected: boolean
  settings: AppSettings
  resolvedTheme: 'light' | 'dark'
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

interface BadgeMeta {
  label: string
  className: string
  icon?: string
}

interface CiStatusMeta {
  icon: string
  color: string
  title: string
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

const MAX_VISIBLE_LABELS = 4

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

const AUTHOR_ROLE_META: Partial<Record<AuthorAssociation, BadgeMeta>> = {
  OWNER: {
    label: 'Owner',
    className: 'bg-purple-500/12 text-purple-700 dark:text-purple-300',
  },
  MEMBER: {
    label: 'Member',
    className: 'bg-sky-500/12 text-sky-700 dark:text-sky-300',
  },
  COLLABORATOR: {
    label: 'Collaborator',
    className: 'bg-indigo-500/12 text-indigo-700 dark:text-indigo-300',
  },
  CONTRIBUTOR: {
    label: 'Contributor',
    className: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  },
  FIRST_TIME_CONTRIBUTOR: {
    label: 'First-time',
    className: 'bg-teal-500/12 text-teal-700 dark:text-teal-300',
  },
  FIRST_TIMER: {
    label: 'First-time',
    className: 'bg-teal-500/12 text-teal-700 dark:text-teal-300',
  },
}

const CI_STATUS_META: Record<CiRollupState, CiStatusMeta> = {
  SUCCESS: {
    icon: 'i-octicon-check-16',
    color: 'text-emerald-600 dark:text-emerald-400',
    title: 'CI checks passed',
  },
  FAILURE: {
    icon: 'i-octicon-x-16',
    color: 'text-red-600 dark:text-red-400',
    title: 'CI checks failed',
  },
  ERROR: {
    icon: 'i-octicon-x-16',
    color: 'text-red-600 dark:text-red-400',
    title: 'CI checks errored',
  },
  PENDING: {
    icon: 'i-octicon-dot-fill-16',
    color: 'text-amber-600 dark:text-amber-400',
    title: 'CI checks pending',
  },
  EXPECTED: {
    icon: 'i-octicon-dot-fill-16',
    color: 'text-amber-600 dark:text-amber-400',
    title: 'CI checks expected',
  },
}

const REVIEW_STATUS_META: Record<ReviewDecision, BadgeMeta> = {
  APPROVED: {
    label: 'Approved',
    icon: 'i-octicon-check-16',
    className: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  },
  CHANGES_REQUESTED: {
    label: 'Changes requested',
    icon: 'i-octicon-file-diff-16',
    className: 'bg-red-500/12 text-red-700 dark:text-red-300',
  },
  REVIEW_REQUIRED: {
    label: 'Review required',
    icon: 'i-octicon-eye-16',
    className: 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
  },
}

const authorAvatarFailed = shallowRef(false)

watch(
  () => props.item.enrichment?.author?.avatarUrl,
  () => {
    authorAvatarFailed.value = false
  },
)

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

const rowDisplay = computed(() => props.settings.rowDisplay)
const reasonMeta = computed(() => REASON_META[props.item.reason] ?? REASON_META.unknown)
const reasonBadgeClass = computed(() => REASON_BADGE_CLASSES[props.item.reason] ?? REASON_BADGE_CLASSES.unknown)

const authorInfo = computed(() => {
  if (!rowDisplay.value.author)
    return null
  const author = props.item.enrichment?.author
  return author?.login ? author : null
})

const authorRoleMeta = computed<BadgeMeta | null>(() => {
  if (!rowDisplay.value.authorAssociation)
    return null
  const association = props.item.enrichment?.authorAssociation
  return association
    ? (AUTHOR_ROLE_META[association] ?? null)
    : null
})

const ciStatusMeta = computed<CiStatusMeta | null>(() => {
  if (!rowDisplay.value.ciStatus)
    return null
  const status = props.item.enrichment?.ciStatus
  return status
    ? (CI_STATUS_META[status] ?? null)
    : null
})

const reviewStatusMeta = computed<BadgeMeta | null>(() => {
  if (!rowDisplay.value.reviewStatus)
    return null
  const decision = props.item.enrichment?.reviewDecision
  return decision
    ? (REVIEW_STATUS_META[decision] ?? null)
    : null
})

const diffStats = computed<{ additions: number, deletions: number } | null>(() => {
  if (!rowDisplay.value.diffStats)
    return null
  const additions = props.item.enrichment?.additions
  const deletions = props.item.enrichment?.deletions
  if (typeof additions !== 'number' || typeof deletions !== 'number')
    return null
  return { additions, deletions }
})

const commentCount = computed<number>(() => {
  if (!rowDisplay.value.comments)
    return 0
  const count = props.item.enrichment?.commentCount
  return typeof count === 'number' && count > 0
    ? count
    : 0
})

const visibleLabels = computed(() => {
  if (!rowDisplay.value.labels)
    return []
  const labels = props.item.enrichment?.labels
  if (!labels || labels.length === 0)
    return []
  return labels.slice(0, MAX_VISIBLE_LABELS).map(label => ({
    name: label.name,
    style: formatLabelColors(label.color, props.resolvedTheme),
  }))
})

const overflowLabelNames = computed<string[]>(() => {
  if (!rowDisplay.value.labels)
    return []
  const labels = props.item.enrichment?.labels
  if (!labels || labels.length <= MAX_VISIBLE_LABELS)
    return []
  return labels.slice(MAX_VISIBLE_LABELS).map(label => label.name)
})

const REACTION_KEYS = Object.keys(REACTION_EMOJI) as Array<keyof ReactionCounts>

const notableReactions = computed(() => {
  if (!rowDisplay.value.reactions || !props.item.enrichment?.reactions)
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

const hasLeftMetadata = computed(() => {
  return !props.hideRepo
    || Boolean(authorInfo.value)
    || Boolean(authorRoleMeta.value)
    || Boolean(ciStatusMeta.value)
    || Boolean(reviewStatusMeta.value)
    || Boolean(diffStats.value)
    || commentCount.value > 0
    || notableReactions.value.length > 0
})

const hasStatusBadges = computed(() => {
  return !reasonMeta.value.hidden
    || props.item.pinned
    || Boolean(props.item.dryRunMatch)
})

const hasMetadataRow = computed(() => hasLeftMetadata.value || hasStatusBadges.value)
const hasLabelsRow = computed(() => visibleLabels.value.length > 0)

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
          class="flex flex-1 flex-wrap gap-x-2 gap-y-1 min-w-0 items-center"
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
            v-if="authorInfo"
            class="inline-flex gap-1 min-w-0 items-center"
            :title="`Author: @${authorInfo.login}`"
          >
            <img
              v-if="authorInfo.avatarUrl && !authorAvatarFailed"
              :src="authorInfo.avatarUrl"
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              class="rounded-full bg-neutral-100 shrink-0 h-3.5 w-3.5 ring-1 ring-black/8 object-cover dark:bg-neutral-800 dark:ring-white/10"
              @error="authorAvatarFailed = true"
            >
            <span class="max-w-28 truncate">@{{ authorInfo.login }}</span>
          </span>

          <span
            v-if="authorRoleMeta"
            class="text-[10px] leading-tight font-medium px-1.25 py-px rounded shrink-0"
            :class="authorRoleMeta.className"
            :title="`Author role: ${authorRoleMeta.label}`"
          >
            {{ authorRoleMeta.label }}
          </span>

          <span
            v-if="ciStatusMeta"
            class="inline-flex shrink-0 items-center"
            :title="ciStatusMeta.title"
            :aria-label="ciStatusMeta.title"
          >
            <span
              class="text-xs"
              :class="[ciStatusMeta.icon, ciStatusMeta.color]"
              aria-hidden="true"
            />
          </span>

          <span
            v-if="reviewStatusMeta"
            class="text-[10px] leading-tight font-medium px-1.25 py-px rounded inline-flex shrink-0 gap-0.5 items-center"
            :class="reviewStatusMeta.className"
            :title="`Review status: ${reviewStatusMeta.label}`"
          >
            <span
              v-if="reviewStatusMeta.icon"
              class="text-[10px]"
              :class="reviewStatusMeta.icon"
              aria-hidden="true"
            />
            {{ reviewStatusMeta.label }}
          </span>

          <span
            v-if="diffStats"
            class="text-[10.5px] font-medium inline-flex shrink-0 gap-1 items-center tabular-nums"
            :title="`+${diffStats.additions} additions, -${diffStats.deletions} deletions`"
          >
            <span class="text-emerald-700 dark:text-emerald-400">+{{ diffStats.additions }}</span>
            <span class="text-red-700 dark:text-red-400">-{{ diffStats.deletions }}</span>
          </span>

          <span
            v-if="commentCount > 0"
            class="text-[10.5px] text-neutral-600 inline-flex shrink-0 gap-0.5 items-center tabular-nums dark:text-neutral-400"
            :title="`${commentCount} ${commentCount === 1 ? 'comment' : 'comments'}`"
          >
            <span class="i-octicon-comment-16 text-[11px]" aria-hidden="true" />
            {{ commentCount }}
          </span>

          <span
            v-for="reaction in notableReactions"
            :key="reaction.emoji"
            class="text-[10.5px] text-neutral-600 shrink-0 tabular-nums dark:text-neutral-400"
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

      <div
        v-if="hasLabelsRow"
        class="mt-1 flex flex-wrap gap-1 items-center"
      >
        <span
          v-for="label in visibleLabels"
          :key="label.name"
          class="text-[10px] leading-tight font-medium px-1.5 py-px border rounded-full max-w-[140px] truncate"
          :style="{
            backgroundColor: label.style.background,
            borderColor: label.style.border,
            color: label.style.color,
          }"
          :title="label.name"
        >
          {{ label.name }}
        </span>
        <span
          v-if="overflowLabelNames.length > 0"
          class="text-[10px] text-neutral-600 leading-tight font-medium px-1.25 py-px rounded-full bg-neutral-500/12 tabular-nums dark:text-neutral-300"
          :title="overflowLabelNames.join(', ')"
        >
          +{{ overflowLabelNames.length }}
        </span>
      </div>
    </div>
  </div>
</template>
