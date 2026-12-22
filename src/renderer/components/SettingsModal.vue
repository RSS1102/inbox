<script setup lang="ts">
import type {
  AppSettings,
  AuthStatus,
  CustomRule,
  EnrichedState,
  NotificationReason,
  RefinedGitHubUserscriptSettings,
  RuleAction,
  ThemeMode,
} from '../../shared/types'
import { computed, ref, shallowRef } from 'vue'
import {
  areAllUserscriptFeaturesEnabled,
  isAnyUserscriptFeatureEnabled,
  REFINED_GITHUB_USERSCRIPT_FEATURES,
  REFINED_GITHUB_USERSCRIPT_REPO_URL,
  setAllUserscriptFeatures,
} from '../../shared/refined-github-userscript'

interface Props {
  settings: AppSettings
  customRules: CustomRule[]
  authStatus: AuthStatus
}

interface Emits {
  (e: 'close'): void
  (e: 'updateSettings', partial: Partial<AppSettings>): void
  (e: 'saveCustomRules', rules: CustomRule[]): void
  (e: 'setManualToken', token: string | null): void
  (e: 'refreshAuth'): void
  (e: 'openExternal', url: string): void
}

const props = defineProps<Props>()
const emit = defineEmits<Emits>()

const activeSection = shallowRef<'general' | 'userscript' | 'presets' | 'custom'>('general')
const tokenInput = shallowRef('')
const botLoginsDraft = shallowRef(props.settings.presets.dependencyBotLogins.join(', '))

const allUserscriptFeaturesEnabled = computed(() => {
  return areAllUserscriptFeaturesEnabled(props.settings.refinedGitHubUserscript)
})

const anyUserscriptFeatureEnabled = computed(() => {
  return isAnyUserscriptFeatureEnabled(props.settings.refinedGitHubUserscript)
})

const newRule = ref<{
  name: string
  repoPattern: string
  reason: NotificationReason | ''
  authorPattern: string
  botOnly: boolean
  titleRegex: string
  state: EnrichedState | ''
  olderThanDays: string
  readState: 'any' | 'unread' | 'read'
  action: RuleAction
}>({
  name: '',
  repoPattern: '',
  reason: '',
  authorPattern: '',
  botOnly: false,
  titleRegex: '',
  state: '',
  olderThanDays: '',
  readState: 'any',
  action: 'markDone',
})

const reasonOptions: NotificationReason[] = [
  'subscribed',
  'ci_activity',
  'review_requested',
  'approval_requested',
  'state_change',
  'comment',
  'mention',
  'author',
  'assigned',
  'team_mention',
  'security_alert',
]

const stateOptions: EnrichedState[] = ['open', 'closed', 'merged', 'draft']

function saveToken(): void {
  const trimmed = tokenInput.value.trim()
  if (!trimmed)
    return
  emit('setManualToken', trimmed)
  tokenInput.value = ''
}

function clearManualToken(): void {
  emit('setManualToken', null)
}

function updatePreset<K extends keyof AppSettings['presets']>(key: K, value: AppSettings['presets'][K]): void {
  emit('updateSettings', {
    presets: {
      ...props.settings.presets,
      [key]: value,
    },
  })
}

function updateUserscriptSetting<K extends keyof RefinedGitHubUserscriptSettings>(
  key: K,
  value: RefinedGitHubUserscriptSettings[K],
): void {
  emit('updateSettings', {
    refinedGitHubUserscript: {
      ...props.settings.refinedGitHubUserscript,
      [key]: value,
    },
  })
}

function toggleAllUserscriptFeatures(enabled: boolean): void {
  emit('updateSettings', {
    refinedGitHubUserscript: setAllUserscriptFeatures(props.settings.refinedGitHubUserscript, enabled),
  })
}

function saveBotLogins(): void {
  const parsed = botLoginsDraft.value
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
  updatePreset('dependencyBotLogins', parsed)
}

function addCustomRule(): void {
  const name = newRule.value.name.trim()
  if (!name)
    return

  const olderNum = Number.parseInt(newRule.value.olderThanDays, 10)
  const rule: CustomRule = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    enabled: true,
    repoPattern: newRule.value.repoPattern.trim() || undefined,
    reasons: newRule.value.reason
      ? [newRule.value.reason]
      : undefined,
    authorPattern: newRule.value.authorPattern.trim() || undefined,
    isBotAuthor: newRule.value.botOnly ? true : undefined,
    titleRegex: newRule.value.titleRegex.trim() || undefined,
    states: newRule.value.state
      ? [newRule.value.state]
      : undefined,
    olderThanDays: !Number.isNaN(olderNum) && olderNum > 0
      ? olderNum
      : undefined,
    readState: newRule.value.readState,
    action: newRule.value.action,
  }

  emit('saveCustomRules', [...props.customRules, rule])
  newRule.value = {
    name: '',
    repoPattern: '',
    reason: '',
    authorPattern: '',
    botOnly: false,
    titleRegex: '',
    state: '',
    olderThanDays: '',
    readState: 'any',
    action: 'markDone',
  }
}

function toggleCustomRule(id: string): void {
  emit('saveCustomRules', props.customRules.map(r => (r.id === id
    ? { ...r, enabled: !r.enabled }
    : r)))
}

function deleteCustomRule(id: string): void {
  emit('saveCustomRules', props.customRules.filter(r => r.id !== id))
}

function formatRuleSummary(rule: CustomRule): string {
  const parts: string[] = []
  if (rule.repoPattern)
    parts.push(`repo:${rule.repoPattern}`)
  if (rule.reasons?.length)
    parts.push(`reason:${rule.reasons.join('|')}`)
  if (rule.states?.length)
    parts.push(`state:${rule.states.join('|')}`)
  if (rule.isBotAuthor)
    parts.push('bot')
  if (rule.authorPattern)
    parts.push(`author:${rule.authorPattern}`)
  if (rule.titleRegex)
    parts.push(`/${rule.titleRegex}/`)
  if (rule.olderThanDays)
    parts.push(`>${rule.olderThanDays}d`)
  if (rule.readState && rule.readState !== 'any')
    parts.push(rule.readState)
  return parts.join(' · ') || 'no conditions'
}
</script>

<template>
  <div
    class="p-6 bg-black/45 flex items-center inset-0 justify-center fixed z-50 backdrop-blur-xs"
    @click.self="emit('close')"
  >
    <div class="border panel-border rounded-xl bg-white flex flex-col h-[min(640px,85vh)] max-h-full max-w-2xl w-full shadow-2xl overflow-hidden dark:bg-[#161b22]">
      <div class="px-5 py-3.5 border-b panel-border flex shrink-0 items-center justify-between">
        <div class="flex gap-2 items-center">
          <span class="i-lucide-sliders-horizontal text-sm text-neutral-500" />
          <h2 class="text-sm font-semibold m-0">
            Settings & Auto-Dismiss Rules
          </h2>
        </div>
        <button
          type="button"
          class="icon-btn"
          title="Close (Esc)"
          @click="emit('close')"
        >
          <span class="i-lucide-x text-sm" />
        </button>
      </div>

      <div class="px-5 py-2 border-b panel-border bg-neutral-50/70 flex shrink-0 gap-1 dark:bg-[#0d1117]">
        <button
          v-for="tab in [
            { id: 'general', label: 'General & Auth' },
            { id: 'userscript', label: 'Userscript' },
            { id: 'presets', label: 'Default Rules' },
            { id: 'custom', label: `Custom Rules (${customRules.length})` },
          ] as const"
          :key="tab.id"
          type="button"
          class="text-xs font-medium px-3 py-1.25 border-0 rounded-md cursor-pointer transition-colors"
          :class="activeSection === tab.id
            ? 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'
            : 'bg-transparent text-neutral-600 hover:bg-neutral-200/70 dark:text-neutral-400 dark:hover:bg-neutral-800'"
          @click="activeSection = tab.id"
        >
          {{ tab.label }}
        </button>
      </div>

      <div class="p-5 flex-1 min-h-0 [scrollbar-gutter:stable] overflow-y-auto">
        <div v-if="activeSection === 'general'" class="space-y-5">
          <section class="p-4 border panel-border rounded-lg">
            <div class="flex items-center justify-between">
              <h3 class="text-xs text-neutral-500 tracking-wide font-semibold m-0 uppercase">
                GitHub Authentication
              </h3>
              <span
                class="text-[11px] font-medium px-2 py-0.5 rounded-full"
                :class="authStatus.configured
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'"
              >
                {{ authStatus.configured ? `Connected (${authStatus.source})` : 'Not connected' }}
              </span>
            </div>

            <p class="text-xs text-neutral-600 mt-2 dark:text-neutral-400">
              GitHub's Notifications API requires a <strong>classic token</strong> (<code>gho_</code> from <code>gh auth login</code> or <code>ghp_</code> PAT with <code>notifications</code> / <code>repo</code> scope).
            </p>

            <div
              v-if="authStatus.configured"
              class="text-xs mt-2.5 px-3 py-2 rounded-md bg-neutral-100 flex items-center justify-between dark:bg-neutral-900"
            >
              <div class="flex gap-2 items-center">
                <img
                  v-if="authStatus.avatarUrl"
                  :src="authStatus.avatarUrl"
                  class="rounded-full h-5 w-5"
                >
                <span class="font-medium">@{{ authStatus.login }}</span>
                <span class="text-[11px] text-neutral-400 font-mono">{{ authStatus.maskedToken }}</span>
              </div>
              <div class="flex gap-2 items-center">
                <button
                  v-if="authStatus.source === 'manual'"
                  type="button"
                  class="text-xs text-red-500 border-0 bg-transparent cursor-pointer hover:underline"
                  @click="clearManualToken"
                >
                  Remove manual token
                </button>
                <button
                  type="button"
                  class="text-[11px] px-2 py-0.75 border panel-border rounded bg-white cursor-pointer dark:bg-neutral-800"
                  @click="emit('refreshAuth')"
                >
                  Re-check
                </button>
              </div>
            </div>

            <div class="mt-3 flex gap-2">
              <input
                v-model="tokenInput"
                type="password"
                placeholder="Optional manual classic token (ghp_…)"
                class="text-xs px-2.5 py-1.5 outline-none border panel-border rounded-md bg-white flex-1 focus:border-sky-500 dark:bg-neutral-900"
                @keydown.enter="saveToken"
              >
              <button
                type="button"
                class="text-xs text-white font-medium px-3 py-1.5 border-0 rounded-md bg-neutral-900 cursor-pointer dark:text-neutral-900 dark:bg-neutral-100 disabled:opacity-40 hover:opacity-90"
                :disabled="!tokenInput.trim()"
                @click="saveToken"
              >
                Save Token
              </button>
            </div>
          </section>

          <section class="p-4 border panel-border rounded-lg space-y-3">
            <h3 class="text-xs text-neutral-500 tracking-wide font-semibold m-0 uppercase">
              Behavior & Display
            </h3>

            <label class="flex gap-4 cursor-pointer items-center justify-between">
              <div>
                <div class="text-xs font-medium">Auto-dismiss matching noise on sync</div>
                <div class="text-[11px] text-neutral-500">Automatically run default & custom rules via GitHub API</div>
              </div>
              <input
                type="checkbox"
                :checked="settings.autoDismissEnabled"
                @change="emit('updateSettings', { autoDismissEnabled: ($event.target as HTMLInputElement).checked })"
              >
            </label>

            <label class="flex gap-4 cursor-pointer items-center justify-between">
              <div>
                <div class="text-xs font-medium">Dry-Run mode</div>
                <div class="text-[11px] text-neutral-500">Tag matching noise items with a badge instead of calling markDone on GitHub</div>
              </div>
              <input
                type="checkbox"
                :checked="settings.dryRun"
                @change="emit('updateSettings', { dryRun: ($event.target as HTMLInputElement).checked })"
              >
            </label>

            <label class="flex gap-4 cursor-pointer items-center justify-between">
              <div>
                <div class="text-xs font-medium">Hide issue / PR numbers</div>
                <div class="text-[11px] text-neutral-500">Cleaner titles like Refined GitHub Notifications</div>
              </div>
              <input
                type="checkbox"
                :checked="settings.hideIssueNumber"
                @change="emit('updateSettings', { hideIssueNumber: ($event.target as HTMLInputElement).checked })"
              >
            </label>

            <label class="flex gap-4 cursor-pointer items-center justify-between">
              <div>
                <div class="text-xs font-medium">Show notable reactions (≥3)</div>
                <div class="text-[11px] text-neutral-500">Display emoji reaction badges from GraphQL enrichment</div>
              </div>
              <input
                type="checkbox"
                :checked="settings.showReactions"
                @change="emit('updateSettings', { showReactions: ($event.target as HTMLInputElement).checked })"
              >
            </label>

            <label class="flex gap-4 cursor-pointer items-center justify-between">
              <div>
                <div class="text-xs font-medium">Inject minimal CSS into GitHub pane</div>
                <div class="text-[11px] text-neutral-500">Hide GitHub's redundant notification shelf and header unread blue dot</div>
              </div>
              <input
                type="checkbox"
                :checked="settings.injectMinimalCss"
                @change="emit('updateSettings', { injectMinimalCss: ($event.target as HTMLInputElement).checked })"
              >
            </label>

            <div class="pt-1 flex gap-4 items-center justify-between">
              <div class="text-xs font-medium">
                Theme (synced with GitHub pane)
              </div>
              <select
                :value="settings.theme"
                class="text-xs px-2.5 py-1 border panel-border rounded-md bg-white dark:bg-neutral-900"
                @change="emit('updateSettings', { theme: ($event.target as HTMLSelectElement).value as ThemeMode })"
              >
                <option value="system">
                  System
                </option>
                <option value="light">
                  Light
                </option>
                <option value="dark">
                  Dark
                </option>
              </select>
            </div>
          </section>
        </div>

        <div v-else-if="activeSection === 'userscript'" class="space-y-3">
          <div class="flex gap-3 items-start justify-between">
            <p class="text-xs text-neutral-500 m-0">
              Built-in webview enhancements ported from
              <button
                type="button"
                class="text-xs text-sky-600 font-medium p-0 border-0 bg-transparent inline-flex gap-0.5 cursor-pointer items-center dark:text-sky-400 hover:underline"
                @click="emit('openExternal', REFINED_GITHUB_USERSCRIPT_REPO_URL)"
              >
                <span>antfu/refined-github-userscript</span>
                <span class="i-lucide-external-link text-[11px]" />
              </button>.
              Toggles apply live to the GitHub pane.
            </p>
            <div class="flex shrink-0 gap-1.5 items-center">
              <button
                type="button"
                class="text-[11px] px-2 py-0.75 border panel-border rounded bg-white cursor-pointer dark:bg-neutral-800 disabled:opacity-40 disabled:cursor-default"
                :disabled="allUserscriptFeaturesEnabled"
                @click="toggleAllUserscriptFeatures(true)"
              >
                Enable all
              </button>
              <button
                type="button"
                class="text-[11px] px-2 py-0.75 border panel-border rounded bg-white cursor-pointer dark:bg-neutral-800 disabled:opacity-40 disabled:cursor-default"
                :disabled="!anyUserscriptFeatureEnabled"
                @click="toggleAllUserscriptFeatures(false)"
              >
                Disable all
              </button>
            </div>
          </div>

          <div
            v-for="feature in REFINED_GITHUB_USERSCRIPT_FEATURES"
            :key="feature.id"
            class="p-3.5 border panel-border rounded-lg"
          >
            <label class="flex gap-4 cursor-pointer items-start justify-between">
              <div class="min-w-0">
                <div class="flex flex-wrap gap-2 items-center">
                  <span class="text-xs font-medium">{{ feature.name }}</span>
                  <span class="text-[10.5px] text-neutral-500 px-1.5 py-0.25 rounded bg-neutral-100 dark:text-neutral-400 dark:bg-neutral-800">
                    {{ feature.appliesTo }}
                  </span>
                </div>
                <div class="text-[11px] text-neutral-500 mt-0.5">
                  {{ feature.description }}
                </div>
              </div>
              <input
                type="checkbox"
                class="mt-0.5 shrink-0"
                :checked="settings.refinedGitHubUserscript[feature.key]"
                @change="updateUserscriptSetting(feature.key, ($event.target as HTMLInputElement).checked)"
              >
            </label>

            <div
              v-if="feature.options.length > 0"
              class="mt-3 pt-2.5 border-t panel-border space-y-2.5"
              :class="settings.refinedGitHubUserscript[feature.key] ? '' : 'opacity-50'"
            >
              <label
                v-for="option in feature.options"
                :key="option.key"
                class="pl-2 flex gap-4 items-center justify-between"
                :class="settings.refinedGitHubUserscript[feature.key] ? 'cursor-pointer' : 'cursor-not-allowed'"
              >
                <div class="min-w-0">
                  <div class="text-[11.5px] font-medium">
                    {{ option.label }}
                  </div>
                  <div class="text-[11px] text-neutral-500">
                    {{ option.description }}
                  </div>
                </div>
                <input
                  type="checkbox"
                  class="shrink-0"
                  :disabled="!settings.refinedGitHubUserscript[feature.key]"
                  :checked="settings.refinedGitHubUserscript[option.key]"
                  @change="updateUserscriptSetting(option.key, ($event.target as HTMLInputElement).checked)"
                >
              </label>
            </div>
          </div>
        </div>

        <div v-else-if="activeSection === 'presets'" class="space-y-3">
          <p class="text-xs text-neutral-500 m-0">
            Rules adapted from <strong>antfu/refined-github-notifications</strong>. Pinned notifications always bypass every rule.
          </p>

          <label class="p-3.5 border panel-border rounded-lg flex cursor-pointer items-center justify-between">
            <div>
              <div class="text-xs font-medium">Closed or merged issues & PRs</div>
              <div class="text-[11px] text-neutral-500">Dismiss closed or merged notifications unless unread with a direct <code>mention</code></div>
            </div>
            <input
              type="checkbox"
              :checked="settings.presets.closedOrMerged"
              @change="updatePreset('closedOrMerged', ($event.target as HTMLInputElement).checked)"
            >
          </label>

          <div class="p-3.5 border panel-border rounded-lg">
            <label class="flex cursor-pointer items-center justify-between">
              <div>
                <div class="text-xs font-medium">Renovate / Dependabot dependency PRs</div>
                <div class="text-[11px] text-neutral-500">Dismiss dependency update PRs when you haven't participated</div>
              </div>
              <input
                type="checkbox"
                :checked="settings.presets.dependencyBots"
                @change="updatePreset('dependencyBots', ($event.target as HTMLInputElement).checked)"
              >
            </label>
            <div class="mt-2.5 flex gap-2 items-center">
              <input
                v-model="botLoginsDraft"
                type="text"
                placeholder="Comma-separated bot logins"
                class="text-[11.5px] px-2 py-1 border panel-border rounded bg-white flex-1 dark:bg-neutral-900"
                @blur="saveBotLogins"
                @keydown.enter="saveBotLogins"
              >
              <button
                type="button"
                class="text-[11px] px-2.5 py-1 border panel-border rounded bg-neutral-100 cursor-pointer dark:bg-neutral-800"
                @click="saveBotLogins"
              >
                Save Bots
              </button>
            </div>
          </div>

          <label class="p-3.5 border panel-border rounded-lg flex cursor-pointer items-center justify-between">
            <div>
              <div class="text-xs font-medium">New commits pushed to PR</div>
              <div class="text-[11px] text-neutral-500">Dismiss silent commit pushes on subscribed PRs with no new comment</div>
            </div>
            <input
              type="checkbox"
              :checked="settings.presets.prCommitPushed"
              @change="updatePreset('prCommitPushed', ($event.target as HTMLInputElement).checked)"
            >
          </label>

          <label class="p-3.5 border panel-border rounded-lg flex cursor-pointer items-center justify-between">
            <div>
              <div class="text-xs font-medium">CI activity & workflow runs</div>
              <div class="text-[11px] text-neutral-500">Dismiss <code>ci_activity</code> and GitHub Actions workflow run notifications</div>
            </div>
            <input
              type="checkbox"
              :checked="settings.presets.ciActivity"
              @change="updatePreset('ciActivity', ($event.target as HTMLInputElement).checked)"
            >
          </label>

          <label class="p-3.5 border panel-border rounded-lg flex cursor-pointer items-center justify-between">
            <div>
              <div class="text-xs font-medium">Cancelled CI workflow runs</div>
              <div class="text-[11px] text-neutral-500">Dismiss <code>ci_activity</code> notifications matching "workflow run cancelled"</div>
            </div>
            <input
              type="checkbox"
              :checked="settings.presets.cancelledCi"
              @change="updatePreset('cancelledCi', ($event.target as HTMLInputElement).checked)"
            >
          </label>

          <label class="p-3.5 border panel-border rounded-lg flex cursor-pointer items-center justify-between">
            <div>
              <div class="text-xs font-medium">Outdated CI workflow runs</div>
              <div class="text-[11px] text-neutral-500">Dismiss CI activity runs superseded by a newer run or newer commit on the same branch</div>
            </div>
            <input
              type="checkbox"
              :checked="settings.presets.outdatedCi"
              @change="updatePreset('outdatedCi', ($event.target as HTMLInputElement).checked)"
            >
          </label>

          <div class="p-3.5 border panel-border rounded-lg flex items-center justify-between">
            <label class="flex flex-1 gap-3 cursor-pointer items-center">
              <input
                type="checkbox"
                :checked="settings.presets.staleReviewOrCi"
                @change="updatePreset('staleReviewOrCi', ($event.target as HTMLInputElement).checked)"
              >
              <div>
                <div class="text-xs font-medium">Stale review requests & CI activity</div>
                <div class="text-[11px] text-neutral-500">Dismiss older than configured days</div>
              </div>
            </label>
            <div class="text-xs flex gap-1.5 items-center">
              <input
                type="number"
                min="1"
                max="90"
                :value="settings.presets.staleDays"
                class="text-xs px-2 py-1 text-center border panel-border rounded bg-white w-16 dark:bg-neutral-900"
                @change="updatePreset('staleDays', Math.max(1, Number(($event.target as HTMLInputElement).value) || 2))"
              >
              <span class="text-neutral-500">days</span>
            </div>
          </div>

          <label class="p-3.5 border panel-border rounded-lg flex cursor-pointer items-center justify-between">
            <div>
              <div class="text-xs font-medium">Older release tags</div>
              <div class="text-[11px] text-neutral-500">Dismiss older release notifications when a newer semver release exists for the same repo or package</div>
            </div>
            <input
              type="checkbox"
              :checked="settings.presets.olderReleases"
              @change="updatePreset('olderReleases', ($event.target as HTMLInputElement).checked)"
            >
          </label>

          <label class="p-3.5 border panel-border rounded-lg flex cursor-pointer items-center justify-between">
            <div>
              <div class="text-xs font-medium">Stale or resolved deployment approvals</div>
              <div class="text-[11px] text-neutral-500">Dismiss <code>approval_requested</code> notifications older than 24h or already approved/resolved</div>
            </div>
            <input
              type="checkbox"
              :checked="settings.presets.staleOrResolvedApprovals"
              @change="updatePreset('staleOrResolvedApprovals', ($event.target as HTMLInputElement).checked)"
            >
          </label>
        </div>

        <div v-else class="space-y-4">
          <div class="p-4 border panel-border rounded-lg">
            <h3 class="text-xs text-neutral-500 tracking-wide font-semibold m-0 mb-3 uppercase">
              Add Custom Rule
            </h3>
            <div class="gap-2.5 grid grid-cols-2">
              <input
                v-model="newRule.name"
                type="text"
                placeholder="Rule name (required)"
                class="text-xs px-2.5 py-1.5 border panel-border rounded bg-white col-span-2 dark:bg-neutral-900"
              >
              <input
                v-model="newRule.repoPattern"
                type="text"
                placeholder="Repo glob (e.g. antfu/* or owner/repo)"
                class="text-xs px-2.5 py-1.5 border panel-border rounded bg-white dark:bg-neutral-900"
              >
              <input
                v-model="newRule.titleRegex"
                type="text"
                placeholder="Title regex (e.g. ^chore\\(release\\))"
                class="text-xs px-2.5 py-1.5 border panel-border rounded bg-white dark:bg-neutral-900"
              >
              <select
                v-model="newRule.reason"
                class="text-xs px-2 py-1.5 border panel-border rounded bg-white dark:bg-neutral-900"
              >
                <option value="">
                  Any reason
                </option>
                <option v-for="r in reasonOptions" :key="r" :value="r">
                  {{ r }}
                </option>
              </select>
              <select
                v-model="newRule.state"
                class="text-xs px-2 py-1.5 border panel-border rounded bg-white dark:bg-neutral-900"
              >
                <option value="">
                  Any state
                </option>
                <option v-for="s in stateOptions" :key="s" :value="s">
                  {{ s }}
                </option>
              </select>
              <input
                v-model="newRule.authorPattern"
                type="text"
                placeholder="Author pattern (e.g. *bot*)"
                class="text-xs px-2.5 py-1.5 border panel-border rounded bg-white dark:bg-neutral-900"
              >
              <input
                v-model="newRule.olderThanDays"
                type="number"
                min="1"
                placeholder="Older than N days"
                class="text-xs px-2.5 py-1.5 border panel-border rounded bg-white dark:bg-neutral-900"
              >
              <select
                v-model="newRule.readState"
                class="text-xs px-2 py-1.5 border panel-border rounded bg-white dark:bg-neutral-900"
              >
                <option value="any">
                  Read or unread
                </option>
                <option value="unread">
                  Unread only
                </option>
                <option value="read">
                  Already read only
                </option>
              </select>
              <select
                v-model="newRule.action"
                class="text-xs px-2 py-1.5 border panel-border rounded bg-white dark:bg-neutral-900"
              >
                <option value="markDone">
                  Action: Mark Done
                </option>
                <option value="markRead">
                  Action: Mark Read
                </option>
                <option value="unsubscribe">
                  Action: Unsubscribe & Done
                </option>
              </select>
            </div>

            <div class="mt-3 flex items-center justify-between">
              <label class="text-xs text-neutral-600 flex gap-1.5 cursor-pointer items-center dark:text-neutral-300">
                <input v-model="newRule.botOnly" type="checkbox">
                <span>Bot authors only</span>
              </label>

              <button
                type="button"
                class="text-xs text-white font-medium px-3 py-1.5 border-0 rounded-md bg-neutral-900 cursor-pointer dark:text-neutral-900 dark:bg-neutral-100 disabled:opacity-40 hover:opacity-90"
                :disabled="!newRule.name.trim()"
                @click="addCustomRule"
              >
                Add Rule
              </button>
            </div>
          </div>

          <div
            v-if="customRules.length === 0"
            class="text-xs text-neutral-400 py-8 text-center border panel-border rounded-lg border-dashed"
          >
            No custom rules yet.
          </div>

          <div
            v-for="rule in customRules"
            :key="rule.id"
            class="px-3.5 py-2.5 border panel-border rounded-lg flex gap-3 items-center justify-between"
          >
            <label class="flex flex-1 gap-2.5 min-w-0 cursor-pointer items-center">
              <input
                type="checkbox"
                :checked="rule.enabled"
                @change="toggleCustomRule(rule.id)"
              >
              <div class="min-w-0">
                <div class="text-xs font-medium truncate">{{ rule.name }}</div>
                <div class="text-[11px] text-neutral-500 truncate">
                  {{ formatRuleSummary(rule) }} → <strong>{{ rule.action }}</strong>
                </div>
              </div>
            </label>
            <button
              type="button"
              class="icon-btn hover:text-red-500!"
              title="Delete rule"
              @click="deleteCustomRule(rule.id)"
            >
              <span class="i-lucide-trash-2 text-xs" />
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
