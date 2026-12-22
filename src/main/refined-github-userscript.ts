// @env node
// Webview integration for https://github.com/antfu/refined-github-userscript (MIT License © 2022-PRESENT Anthony Fu)
import type { RefinedGitHubUserscriptSettings } from '../shared/types'
import { isAnyUserscriptFeatureEnabled, mergeRefinedGitHubUserscriptSettings } from '../shared/refined-github-userscript'
import { isGitHubUrl } from '../shared/url'
import { isGitHubAuthUrl } from './browser-navigation'
import { IMAGE_LIGHTBOX_RUNTIME_SOURCE } from './userscript/image-lightbox'
import { LAST_READ_RUNTIME_SOURCE } from './userscript/last-read'
import { NOTIFICATIONS_RUNTIME_SOURCE } from './userscript/notifications'
import { buildUserscriptCss } from './userscript/styles'

export { buildUserscriptCss }

const CONTROLLER_GLOBAL_KEY = '__refinedGitHubUserscript__'

export function shouldInjectRefinedGitHubUserscript(rawUrl: string): boolean {
  if (!rawUrl)
    return false
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
      return false
    if (parsed.hostname.toLowerCase() !== 'github.com')
      return false
    return !isGitHubAuthUrl(rawUrl)
  }
  catch {
    return false
  }
}

export function buildUserscriptBootstrapScript(settings: RefinedGitHubUserscriptSettings): string {
  const serializedConfig = JSON.stringify(mergeRefinedGitHubUserscriptSettings(settings))
  return `(function () {
  const CONFIG = ${serializedConfig};
  const GLOBAL_KEY = ${JSON.stringify(CONTROLLER_GLOBAL_KEY)};

  if (globalThis[GLOBAL_KEY] && typeof globalThis[GLOBAL_KEY].apply === 'function') {
    globalThis[GLOBAL_KEY].apply(CONFIG);
    return;
  }

${IMAGE_LIGHTBOX_RUNTIME_SOURCE}
${LAST_READ_RUNTIME_SOURCE}
${NOTIFICATIONS_RUNTIME_SOURCE}

  const lightboxModule = createImageLightboxFeature();
  const features = [
    lightboxModule.feature,
    createNotificationsFeature(lightboxModule.isLightboxOpen),
    createLastReadFeature(),
  ];

  const cleanups = new Map();
  let currentConfig = CONFIG;
  let previousUrl;
  let lastHref = globalThis.location.href;
  let started = false;

  function runCleanup(id) {
    const cleanup = cleanups.get(id);
    if (!cleanup)
      return;
    cleanups.delete(id);
    try {
      cleanup();
    }
    catch {
      // ignore cleanup errors on detached nodes
    }
  }

  function run() {
    let url;
    try {
      url = new URL(globalThis.location.href);
    }
    catch {
      return;
    }

    for (const feature of features) {
      runCleanup(feature.id);

      if (!feature.isEnabled(currentConfig))
        continue;

      if (!feature.match(url))
        continue;

      try {
        const cleanup = feature.setup({ url: url, previousUrl: previousUrl, config: currentConfig });
        if (typeof cleanup === 'function')
          cleanups.set(feature.id, cleanup);
      }
      catch {
        // isolate individual feature errors
      }
    }

    previousUrl = url;
  }

  function attachNavigationListeners() {
    if (started)
      return;
    started = true;

    const onNavigate = function () {
      lastHref = globalThis.location.href;
      run();
    };
    const onPossibleUrlChange = function () {
      const nextHref = globalThis.location.href;
      if (nextHref !== lastHref) {
        lastHref = nextHref;
        run();
      }
    };

    document.addEventListener('pjax:end', onNavigate);
    document.addEventListener('turbo:render', onNavigate);
    document.addEventListener('turbo:load', onNavigate);
    globalThis.addEventListener('popstate', onPossibleUrlChange);

    if (globalThis.history) {
      const originalPushState = globalThis.history.pushState;
      const originalReplaceState = globalThis.history.replaceState;
      if (typeof originalPushState === 'function') {
        globalThis.history.pushState = function patchedPushState() {
          const result = originalPushState.apply(this, arguments);
          onPossibleUrlChange();
          return result;
        };
      }
      if (typeof originalReplaceState === 'function') {
        globalThis.history.replaceState = function patchedReplaceState() {
          const result = originalReplaceState.apply(this, arguments);
          onPossibleUrlChange();
          return result;
        };
      }
    }
  }

  globalThis[GLOBAL_KEY] = {
    apply: function (nextConfig) {
      currentConfig = nextConfig;
      attachNavigationListeners();
      run();
    },
    getConfig: function () {
      return currentConfig;
    },
  };

  globalThis[GLOBAL_KEY].apply(CONFIG);
})();`
}

export function buildUserscriptUpdateScript(settings: RefinedGitHubUserscriptSettings): string {
  const serializedConfig = JSON.stringify(mergeRefinedGitHubUserscriptSettings(settings))
  return `(function () {
  const ctrl = globalThis[${JSON.stringify(CONTROLLER_GLOBAL_KEY)}];
  if (ctrl && typeof ctrl.apply === 'function') {
    ctrl.apply(${serializedConfig});
    return true;
  }
  return false;
})();`
}

export interface UserscriptWebContentsTarget {
  isDestroyed: () => boolean
  getURL: () => string
  insertCSS: (css: string) => Promise<string>
  removeInsertedCSS: (key: string) => Promise<void>
  executeJavaScript: (code: string) => Promise<unknown>
}

export class RefinedGitHubUserscriptController {
  private settings: RefinedGitHubUserscriptSettings
  private injectedCssKey: string | null = null
  private hasInjectedJs = false
  private applyQueue: Promise<void> = Promise.resolve()

  constructor(initialSettings: RefinedGitHubUserscriptSettings) {
    this.settings = mergeRefinedGitHubUserscriptSettings(initialSettings)
  }

  setSettings(next: RefinedGitHubUserscriptSettings): void {
    this.settings = mergeRefinedGitHubUserscriptSettings(next)
  }

  apply(wc: UserscriptWebContentsTarget): Promise<void> {
    this.applyQueue = this.applyQueue
      .catch(() => {})
      .then(() => this.runApply(wc))
    return this.applyQueue
  }

  private async removeCss(wc: UserscriptWebContentsTarget): Promise<void> {
    if (!this.injectedCssKey)
      return
    const key = this.injectedCssKey
    this.injectedCssKey = null
    if (!wc.isDestroyed())
      await wc.removeInsertedCSS(key).catch(() => {})
  }

  private async runApply(wc: UserscriptWebContentsTarget): Promise<void> {
    if (wc.isDestroyed())
      return

    const currentUrl = wc.getURL()
    const allowed = shouldInjectRefinedGitHubUserscript(currentUrl)
    const activeSettings = allowed
      ? this.settings
      : {
          ...this.settings,
          imageLightbox: false,
          lastRead: false,
          notifications: false,
        }

    await this.removeCss(wc)

    if (wc.isDestroyed())
      return

    if (!allowed) {
      if (this.hasInjectedJs && isGitHubUrl(currentUrl))
        await wc.executeJavaScript(buildUserscriptUpdateScript(activeSettings)).catch(() => {})
      this.hasInjectedJs = false
      return
    }

    const css = buildUserscriptCss(activeSettings)
    if (css)
      this.injectedCssKey = await wc.insertCSS(css).catch(() => null)

    if (wc.isDestroyed())
      return

    const updated = await wc
      .executeJavaScript(buildUserscriptUpdateScript(activeSettings))
      .catch(() => false)

    if (updated) {
      this.hasInjectedJs = true
      return
    }

    if (isAnyUserscriptFeatureEnabled(activeSettings) && !wc.isDestroyed()) {
      await wc.executeJavaScript(buildUserscriptBootstrapScript(activeSettings)).catch(() => {})
      this.hasInjectedJs = true
    }
  }
}
