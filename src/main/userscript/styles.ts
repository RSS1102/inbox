// @env node
// Styles ported from https://github.com/antfu/refined-github-userscript (MIT License © 2022-PRESENT Anthony Fu)
import type { RefinedGitHubUserscriptSettings } from '../../shared/types'

const LIGHTBOX_CLASS = 'rgu-image-lightbox'
const LIGHTBOX_ACTIVE_CLASS = 'rgu-image-lightbox-active'
const LIGHTBOX_OPEN_CLASS = 'rgu-image-lightbox-open'

const LIGHT_MODE_VARS = `
  --rgu-lightbox-bg: rgb(246 248 250 / 94%);
  --rgu-lightbox-chrome-bg: rgb(255 255 255 / 86%);
  --rgu-lightbox-footer-bg: rgb(255 255 255 / 76%);
  --rgu-lightbox-fg: #1f2328;
  --rgu-lightbox-muted: #59636e;
  --rgu-lightbox-subtle: #6e7781;
  --rgu-lightbox-border: rgb(31 35 40 / 12%);
  --rgu-lightbox-btn-bg: rgb(31 35 40 / 5%);
  --rgu-lightbox-btn-border: rgb(31 35 40 / 14%);
  --rgu-lightbox-btn-hover: rgb(31 35 40 / 10%);
  --rgu-lightbox-nav-bg: rgb(255 255 255 / 92%);
  --rgu-lightbox-nav-hover: #ffffff;
  --rgu-lightbox-img-outline: rgb(31 35 40 / 12%);
  --rgu-lightbox-shadow: 0 20px 56px rgb(31 35 40 / 18%);
`

const IMAGE_LIGHTBOX_CSS = `
html.${LIGHTBOX_ACTIVE_CLASS} :is(.markdown-body, [data-testid='markdown-body']) :is(
  a[href*='user-attachments/assets/'] img,
  a[href*='githubusercontent.com/'] img,
  a[href$='.png' i] img,
  a[href$='.jpg' i] img,
  a[href$='.jpeg' i] img,
  a[href$='.gif' i] img,
  a[href$='.webp' i] img,
  a[href$='.avif' i] img,
  :not(a, button, summary, g-emoji) > img
):not(.emoji, .avatar) {
  cursor: zoom-in;
}

html.${LIGHTBOX_OPEN_CLASS},
html.${LIGHTBOX_OPEN_CLASS} body {
  overflow: hidden !important;
}

.${LIGHTBOX_CLASS} {
  --rgu-lightbox-bg: rgb(13 17 23 / 92%);
  --rgu-lightbox-chrome-bg: rgb(13 17 23 / 74%);
  --rgu-lightbox-footer-bg: rgb(13 17 23 / 58%);
  --rgu-lightbox-fg: #f6f8fa;
  --rgu-lightbox-muted: rgb(255 255 255 / 72%);
  --rgu-lightbox-subtle: rgb(255 255 255 / 46%);
  --rgu-lightbox-border: rgb(255 255 255 / 10%);
  --rgu-lightbox-btn-bg: rgb(255 255 255 / 8%);
  --rgu-lightbox-btn-border: rgb(255 255 255 / 14%);
  --rgu-lightbox-btn-hover: rgb(255 255 255 / 16%);
  --rgu-lightbox-nav-bg: rgb(22 27 34 / 84%);
  --rgu-lightbox-nav-hover: rgb(33 38 45 / 96%);
  --rgu-lightbox-img-outline: rgb(255 255 255 / 12%);
  --rgu-lightbox-shadow: 0 24px 64px rgb(0 0 0 / 65%);

  position: fixed;
  inset: 0;
  z-index: 10000;
  display: flex;
  flex-direction: column;
  background: var(--rgu-lightbox-bg);
  backdrop-filter: blur(12px);
  color: var(--rgu-lightbox-fg);
  font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  opacity: 0;
  transition: opacity 140ms ease-out;
  outline: none;
}

html[data-color-mode='light'] .${LIGHTBOX_CLASS} {
${LIGHT_MODE_VARS}
}

@media (prefers-color-scheme: light) {
  html[data-color-mode='auto'] .${LIGHTBOX_CLASS} {
${LIGHT_MODE_VARS}
  }
}

.${LIGHTBOX_CLASS}.${LIGHTBOX_CLASS}-visible {
  opacity: 1;
}

.${LIGHTBOX_CLASS}.${LIGHTBOX_CLASS}-visible .${LIGHTBOX_CLASS}-image {
  scale: 1;
}

.${LIGHTBOX_CLASS} *,
.${LIGHTBOX_CLASS} *::before,
.${LIGHTBOX_CLASS} *::after {
  box-sizing: border-box;
}

.${LIGHTBOX_CLASS}-header {
  flex-shrink: 0;
  height: 56px;
  padding: 0 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  background: var(--rgu-lightbox-chrome-bg);
  border-bottom: 1px solid var(--rgu-lightbox-border);
}

.${LIGHTBOX_CLASS}-meta {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 12px;
}

.${LIGHTBOX_CLASS}-counter {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  padding: 0 9px;
  border-radius: 9999px;
  background: var(--rgu-lightbox-btn-bg);
  border: 1px solid var(--rgu-lightbox-btn-border);
  color: var(--rgu-lightbox-fg);
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.01em;
}

.${LIGHTBOX_CLASS}-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--rgu-lightbox-muted);
}

.${LIGHTBOX_CLASS}-segment-last {
  color: var(--rgu-lightbox-fg);
}

.${LIGHTBOX_CLASS}-separator {
  color: var(--rgu-lightbox-subtle);
}

.${LIGHTBOX_CLASS}-actions {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 8px;
}

.${LIGHTBOX_CLASS}-button {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 11px;
  border-radius: 6px;
  border: 1px solid var(--rgu-lightbox-btn-border);
  background: var(--rgu-lightbox-btn-bg);
  color: var(--rgu-lightbox-fg);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1;
  text-decoration: none;
  cursor: pointer;
  transition: background-color 120ms, border-color 120ms, color 120ms;
}

.${LIGHTBOX_CLASS}-button:hover {
  background-color: var(--rgu-lightbox-btn-hover);
  border-color: var(--rgu-lightbox-btn-border);
  color: var(--rgu-lightbox-fg);
  text-decoration: none;
}

.${LIGHTBOX_CLASS}-button:focus-visible,
.${LIGHTBOX_CLASS}-nav:focus-visible {
  outline: 2px solid var(--focus-outlineColor, #2f81f7);
  outline-offset: 2px;
}

.${LIGHTBOX_CLASS}-button-icon {
  width: 32px;
  padding: 0;
}

.${LIGHTBOX_CLASS}-stage {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px 76px;
  overflow: hidden;
  user-select: none;
}

.${LIGHTBOX_CLASS}-stage.${LIGHTBOX_CLASS}-zoomed {
  overflow: auto;
  align-items: flex-start;
  justify-content: safe center;
  padding: 32px;
}

.${LIGHTBOX_CLASS}-stage.${LIGHTBOX_CLASS}-zoomed .${LIGHTBOX_CLASS}-image {
  max-width: none;
  max-height: none;
  cursor: zoom-out;
  scale: none;
}

.${LIGHTBOX_CLASS}-image {
  display: block;
  max-width: 100%;
  max-height: 100%;
  width: auto;
  height: auto;
  object-fit: contain;
  border-radius: 8px;
  background-color: var(--rgu-lightbox-btn-bg);
  outline: 1px solid var(--rgu-lightbox-img-outline);
  box-shadow: var(--rgu-lightbox-shadow);
  cursor: zoom-in;
  scale: 0.985;
  transition: scale 140ms ease-out;
}

.${LIGHTBOX_CLASS}-nav {
  position: fixed;
  top: 50%;
  translate: 0 -50%;
  z-index: 2;
  width: 44px;
  height: 44px;
  padding: 0;
  border-radius: 9999px;
  border: 1px solid var(--rgu-lightbox-btn-border);
  background-color: var(--rgu-lightbox-nav-bg);
  color: var(--rgu-lightbox-fg);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: 0 8px 24px rgb(0 0 0 / 28%);
  transition: background-color 120ms, border-color 120ms, scale 120ms;
}

.${LIGHTBOX_CLASS}-nav:hover {
  background-color: var(--rgu-lightbox-nav-hover);
  scale: 1.04;
}

.${LIGHTBOX_CLASS}-nav[hidden],
.${LIGHTBOX_CLASS}-hint[hidden] {
  display: none;
}

.${LIGHTBOX_CLASS}-prev {
  left: 18px;
}

.${LIGHTBOX_CLASS}-next {
  right: 18px;
}

.${LIGHTBOX_CLASS}-footer {
  flex-shrink: 0;
  height: 36px;
  padding: 0 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  background: var(--rgu-lightbox-footer-bg);
  border-top: 1px solid var(--rgu-lightbox-border);
  color: var(--rgu-lightbox-subtle);
  font-size: 11.5px;
}

.${LIGHTBOX_CLASS}-hint {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.${LIGHTBOX_CLASS}-kbd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 18px;
  padding: 0 5px;
  border-radius: 4px;
  background: var(--rgu-lightbox-btn-bg);
  border: 1px solid var(--rgu-lightbox-btn-border);
  color: var(--rgu-lightbox-muted);
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 500;
  box-shadow: none;
}

@media (prefers-reduced-motion: reduce) {
  .${LIGHTBOX_CLASS},
  .${LIGHTBOX_CLASS}-image,
  .${LIGHTBOX_CLASS}-button,
  .${LIGHTBOX_CLASS}-nav {
    transition: none;
  }
}

@media (max-width: 640px) {
  .${LIGHTBOX_CLASS}-stage {
    padding: 16px 56px;
  }

  .${LIGHTBOX_CLASS}-open-label {
    display: none;
  }
}
`

function buildNotificationsCss(options: {
  hideCheckbox: boolean
  enhanceNotificationShelf: boolean
  hideEmptyInboxImage: boolean
}): string {
  return [
    `
/* Refined GitHub Userscript: Notifications */
[data-rgu-hidden="true"] {
  display: none !important;
}
.mail-status.unread {
  display: none !important;
}
.AppHeader .AppHeader-button.AppHeader-button--hasIndicator::before {
  display: none !important;
}
[class*="styles-module__notificationIndicator"]::before {
  display: none !important;
}
.notifications-v2 .js-check-all-container {
  max-width: 1000px;
  margin: 0 auto;
}
@media (min-width: 768px) {
  .js-notifications-container {
    flex-direction: column !important;
  }
  .js-notifications-container > .d-none.d-md-flex {
    display: none !important;
  }
  .js-notifications-container > .col-md-9 {
    width: 100% !important;
  }
}
@media (min-width: 1268px) {
  .js-notifications-container {
    flex-direction: row !important;
  }
  .js-notifications-container > .d-none.d-md-flex {
    display: flex !important;
  }
}
`,
    options.hideCheckbox && `
.notifications-list-item > *:first-child label {
  opacity: 0 !important;
  width: 0 !important;
  margin-right: -10px !important;
}
`,
    options.enhanceNotificationShelf && `
.js-notification-shelf {
  display: none !important;
}
.btn-hover-primary {
  transform: scale(1.2);
  transition: all .3s ease-in-out;
}
.btn-hover-primary:hover {
  color: var(--color-btn-primary-text);
  background-color: var(--color-btn-primary-bg);
  border-color: var(--color-btn-primary-border);
  box-shadow: var(--color-btn-primary-shadow), var(--color-btn-primary-inset-shadow);
}
`,
    options.hideEmptyInboxImage && `
.js-notifications-blankslate picture {
  display: none !important;
}
`,
  ]
    .filter(Boolean)
    .join('\n')
}

export function buildUserscriptCss(settings: RefinedGitHubUserscriptSettings): string {
  const parts: string[] = []
  if (settings.imageLightbox)
    parts.push(IMAGE_LIGHTBOX_CSS)
  if (settings.notifications) {
    parts.push(buildNotificationsCss({
      hideCheckbox: settings.notificationsHideCheckbox,
      enhanceNotificationShelf: settings.notificationsEnhanceShelf,
      hideEmptyInboxImage: settings.notificationsHideEmptyInboxImage,
    }))
  }
  return parts.join('\n').trim()
}
