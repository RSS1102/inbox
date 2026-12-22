// @env node
import type { BrowserBounds, BrowserPaneState, ThemeMode, WindowLayoutState } from '../shared/types'
import { join } from 'node:path'
import process from 'node:process'
import { BrowserWindow, clipboard, Menu, nativeTheme, session, shell, WebContentsView } from 'electron'
import { MINIMAL_GITHUB_CSS } from '../shared/constants'
import { isGitHubUrl } from '../shared/url'
import {
  decideNavigation,
  decideWindowOpen,
  GITHUB_PARTITION,
  isAllowedPopupUrl,
  isGitHubAuthUrl,
  resolveAuthFlowAfterCommit,
  resolveAuthFlowOnRedirect,
  sanitizeBrowserUserAgent,
} from './browser-navigation'
import { createContextMenuTemplate, matchDevToolsShortcut } from './devtools'

const BROWSER_DEVTOOLS_TITLE = 'DevTools - GitHub Pane'

export interface WindowManagerCallbacks {
  onBrowserState: (state: BrowserPaneState) => void
  onThemeResolved: (theme: 'light' | 'dark') => void
  onTrafficLightsChanged: (visible: boolean) => void
  onShortcutMarkDone: () => void
  onWindowFocus: () => void
  onWindowResize: (width: number, height: number) => void
}

export class WindowManager {
  readonly mainWindow: BrowserWindow
  readonly browserView: WebContentsView
  private injectMinimalCss: boolean
  private injectedCssKey: string | null = null
  private browserVisible = false
  private authFlowActive = false
  private currentBounds: BrowserBounds = {
    x: 360,
    y: 38,
    width: 1080,
    height: 860,
  }

  private state: BrowserPaneState = {
    url: '',
    title: '',
    loading: false,
    canGoBack: false,
    canGoForward: false,
    collapsed: false,
  }

  constructor(
    layout: WindowLayoutState,
    themeMode: ThemeMode,
    injectMinimalCss: boolean,
    private readonly callbacks: WindowManagerCallbacks,
  ) {
    this.injectMinimalCss = injectMinimalCss
    this.state.collapsed = layout.browserCollapsed
    nativeTheme.themeSource = themeMode

    this.mainWindow = new BrowserWindow({
      width: Math.max(960, layout.width),
      height: Math.max(640, layout.height),
      minWidth: 780,
      minHeight: 540,
      title: 'Refined Notifications',
      titleBarStyle: process.platform === 'darwin'
        ? 'hiddenInset'
        : 'default',
      trafficLightPosition: process.platform === 'darwin'
        ? { x: 14, y: 12 }
        : undefined,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#0a0a0a' : '#ffffff',
      webPreferences: {
        preload: join(import.meta.dirname, '../preload/index.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        devTools: true,
      },
    })

    const githubSession = session.fromPartition(GITHUB_PARTITION)
    githubSession.setUserAgent(sanitizeBrowserUserAgent(githubSession.getUserAgent()))

    this.browserView = new WebContentsView({
      webPreferences: this.createGitHubWebPreferences(),
    })

    this.mainWindow.contentView.addChildView(this.browserView)
    this.browserView.setVisible(false)

    this.setupWindowEvents()
    this.setupBrowserViewEvents()
  }

  private setupWindowEvents(): void {
    this.mainWindow.on('focus', () => {
      this.callbacks.onWindowFocus()
    })

    this.mainWindow.on('resize', () => {
      const [width, height] = this.mainWindow.getSize()
      this.callbacks.onWindowResize(width, height)
    })

    if (process.platform === 'darwin') {
      this.mainWindow.on('enter-full-screen', () => {
        this.callbacks.onTrafficLightsChanged(false)
      })

      this.mainWindow.on('leave-full-screen', () => {
        this.callbacks.onTrafficLightsChanged(true)
      })
    }

    this.mainWindow.webContents.on('before-input-event', (event, input) => {
      this.handleGlobalShortcut(event, input)
    })

    this.attachContextMenu(this.mainWindow.webContents, false)

    nativeTheme.on('updated', () => {
      const resolved = this.getResolvedTheme()
      this.mainWindow.setBackgroundColor(resolved === 'dark'
        ? '#0a0a0a'
        : '#ffffff')
      this.callbacks.onThemeResolved(resolved)
    })
  }

  private setupBrowserViewEvents(): void {
    const wc = this.browserView.webContents

    wc.on('before-input-event', (event, input) => {
      this.handleGlobalShortcut(event, input)
    })

    this.attachContextMenu(wc, true)

    wc.setWindowOpenHandler((details) => {
      const { decision, nextAuthFlowActive } = decideWindowOpen(
        details,
        wc.getURL(),
        this.authFlowActive,
      )
      this.authFlowActive = nextAuthFlowActive

      if (decision.action === 'allow-popup')
        return this.createAuthPopupResponse()

      if (decision.action === 'load-in-pane') {
        void wc.loadURL(decision.url, decision.options).catch(() => {})
        return { action: 'deny' }
      }

      if (decision.action === 'open-external')
        void shell.openExternal(decision.url)

      return { action: 'deny' }
    })

    wc.on('did-create-window', (childWindow) => {
      this.configureAuthPopupWindow(childWindow)
    })

    wc.on('will-navigate', (details) => {
      const { decision, nextAuthFlowActive } = decideNavigation(
        details.url,
        wc.getURL(),
        this.authFlowActive,
      )
      this.authFlowActive = nextAuthFlowActive

      if (decision === 'open-external') {
        details.preventDefault()
        void shell.openExternal(details.url)
      }
    })

    wc.on('will-redirect', (details) => {
      if (!details.isMainFrame)
        return
      this.authFlowActive = resolveAuthFlowOnRedirect(
        details.url,
        wc.getURL(),
        this.authFlowActive,
      )
    })

    wc.on('did-start-loading', () => {
      this.updateBrowserState({ loading: true })
    })

    wc.on('did-stop-loading', () => {
      this.updateBrowserState({
        loading: false,
        url: wc.getURL(),
        title: wc.getTitle(),
        canGoBack: wc.navigationHistory.canGoBack(),
        canGoForward: wc.navigationHistory.canGoForward(),
      })
    })

    wc.on('did-navigate', (_event, url) => {
      this.authFlowActive = resolveAuthFlowAfterCommit(url)
      this.updateBrowserState({
        url,
        title: wc.getTitle(),
        canGoBack: wc.navigationHistory.canGoBack(),
        canGoForward: wc.navigationHistory.canGoForward(),
      })
      void this.applyMinimalCssIfEnabled()
    })

    wc.on('did-navigate-in-page', (_event, url) => {
      this.updateBrowserState({
        url,
        title: wc.getTitle(),
        canGoBack: wc.navigationHistory.canGoBack(),
        canGoForward: wc.navigationHistory.canGoForward(),
      })
    })

    wc.on('dom-ready', () => {
      void this.applyMinimalCssIfEnabled()
    })

    wc.on('page-title-updated', (_event, title) => {
      this.updateBrowserState({ title })
    })
  }

  private createGitHubWebPreferences(): Electron.WebPreferences {
    return {
      partition: GITHUB_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: true,
      // macOS Electron cannot access system/iCloud passkeys for github.com and lacks
      // Chromium Views WebAuthn dialogs; hiding PublicKeyCredential prevents GitHub's
      // "partial passkey support" warning and infinite hang so it falls back to password + 2FA / GitHub Mobile.
      disableBlinkFeatures: process.platform === 'darwin'
        ? 'WebAuth'
        : undefined,
    }
  }

  private createAuthPopupResponse(): Electron.WindowOpenHandlerResponse {
    return {
      action: 'allow',
      outlivesOpener: false,
      overrideBrowserWindowOptions: {
        parent: this.mainWindow,
        width: 560,
        height: 720,
        minWidth: 420,
        minHeight: 500,
        autoHideMenuBar: true,
        backgroundColor: nativeTheme.shouldUseDarkColors
          ? '#0d1117'
          : '#ffffff',
        webPreferences: this.createGitHubWebPreferences(),
      },
    }
  }

  private configureAuthPopupWindow(childWindow: BrowserWindow): void {
    const childWc = childWindow.webContents
    this.attachContextMenu(childWc, false, childWindow)

    childWc.setWindowOpenHandler(({ url }) => {
      if (isAllowedPopupUrl(url))
        return this.createAuthPopupResponse()
      return { action: 'deny' }
    })

    childWc.on('did-create-window', (nestedWindow) => {
      this.configureAuthPopupWindow(nestedWindow)
    })

    childWc.on('will-navigate', (details) => {
      if (!isAllowedPopupUrl(details.url))
        details.preventDefault()
    })

    childWc.on('will-redirect', (details) => {
      if (details.isMainFrame && !isAllowedPopupUrl(details.url))
        details.preventDefault()
    })
  }

  private attachContextMenu(
    wc: Electron.WebContents,
    detachDevTools: boolean,
    hostWindow: BrowserWindow = this.mainWindow,
  ): void {
    wc.on('context-menu', (_event, params) => {
      if (wc.isDestroyed() || hostWindow.isDestroyed())
        return
      const template = createContextMenuTemplate(params, {
        copyLink: url => clipboard.writeText(url),
        openExternal: (url) => {
          void shell.openExternal(url)
        },
        inspectElement: (x, y) => {
          if (wc.isDestroyed())
            return
          if (detachDevTools && !wc.isDevToolsOpened())
            wc.openDevTools({ mode: 'detach', title: BROWSER_DEVTOOLS_TITLE })
          wc.inspectElement(x, y)
          if (wc.devToolsWebContents && !wc.devToolsWebContents.isDestroyed())
            wc.devToolsWebContents.focus()
        },
      })
      Menu.buildFromTemplate(template).popup({ window: hostWindow })
    })
  }

  private handleGlobalShortcut(
    event: Electron.Event,
    input: Electron.Input,
  ): void {
    const devToolsTarget = matchDevToolsShortcut(input)
    if (devToolsTarget) {
      event.preventDefault()
      if (!input.isAutoRepeat) {
        if (devToolsTarget === 'main')
          this.toggleMainDevTools()
        else
          this.toggleBrowserDevTools()
      }
      return
    }

    // Option+X on macOS produces key '≈' with code 'KeyX'; checking code handles all platforms
    if (
      input.type === 'keyDown'
      && input.alt
      && !input.control
      && !input.meta
      && !input.shift
      && input.code === 'KeyX'
    ) {
      event.preventDefault()
      this.callbacks.onShortcutMarkDone()
    }
  }

  toggleMainDevTools(): void {
    const wc = this.mainWindow.webContents
    if (wc.isDestroyed())
      return
    if (wc.isDevToolsOpened())
      wc.closeDevTools()
    else
      wc.openDevTools()
  }

  toggleBrowserDevTools(): void {
    const wc = this.browserView.webContents
    if (wc.isDestroyed())
      return
    if (wc.isDevToolsOpened())
      wc.closeDevTools()
    else
      wc.openDevTools({ mode: 'detach', title: BROWSER_DEVTOOLS_TITLE })
  }

  private async applyMinimalCssIfEnabled(): Promise<void> {
    const wc = this.browserView.webContents
    const currentUrl = wc.getURL()
    if (!isGitHubUrl(currentUrl) || isGitHubAuthUrl(currentUrl))
      return

    if (this.injectedCssKey) {
      await wc.removeInsertedCSS(this.injectedCssKey).catch(() => {})
      this.injectedCssKey = null
    }

    if (this.injectMinimalCss) {
      this.injectedCssKey = await wc.insertCSS(MINIMAL_GITHUB_CSS).catch(() => null)
    }
  }

  private updateBrowserState(patch: Partial<BrowserPaneState>): void {
    this.state = {
      ...this.state,
      ...patch,
    }
    this.callbacks.onBrowserState({ ...this.state })
  }

  getBrowserState(): BrowserPaneState {
    return { ...this.state }
  }

  getResolvedTheme(): 'light' | 'dark' {
    return nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
  }

  hasTrafficLights(): boolean {
    return process.platform === 'darwin' && !this.mainWindow.isFullScreen()
  }

  setThemeMode(mode: ThemeMode): void {
    nativeTheme.themeSource = mode
  }

  setInjectMinimalCss(enabled: boolean): void {
    this.injectMinimalCss = enabled
    void this.applyMinimalCssIfEnabled()
  }

  async loadRenderer(): Promise<void> {
    const devUrl = process.env.ELECTRON_RENDERER_URL
    if (devUrl) {
      await this.mainWindow.loadURL(devUrl)
    }
    else {
      await this.mainWindow.loadFile(join(import.meta.dirname, '../renderer/index.html'))
    }
  }

  async openUrl(url: string): Promise<void> {
    if (!url.startsWith('http://') && !url.startsWith('https://'))
      return
    this.authFlowActive = resolveAuthFlowAfterCommit(url)
    this.updateBrowserState({ url, loading: true })
    await this.browserView.webContents.loadURL(url).catch(() => {})
  }

  navigate(action: 'back' | 'forward' | 'reload'): void {
    const wc = this.browserView.webContents
    if (action === 'back' && wc.navigationHistory.canGoBack())
      wc.navigationHistory.goBack()
    else if (action === 'forward' && wc.navigationHistory.canGoForward())
      wc.navigationHistory.goForward()
    else if (action === 'reload')
      wc.reload()
  }

  setBrowserLayout(bounds: BrowserBounds, visible: boolean): void {
    this.currentBounds = {
      x: Math.max(0, Math.round(bounds.x)),
      y: Math.max(0, Math.round(bounds.y)),
      width: Math.max(0, Math.round(bounds.width)),
      height: Math.max(0, Math.round(bounds.height)),
    }
    this.browserVisible = visible && this.currentBounds.width > 0 && this.currentBounds.height > 0
    this.browserView.setBounds(this.currentBounds)
    this.browserView.setVisible(this.browserVisible)
    this.updateBrowserState({ collapsed: !visible })
  }
}
