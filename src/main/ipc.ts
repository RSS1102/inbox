// @env node
import type {
  AppSettings,
  AuthStatus,
  BrowserBounds,
  CustomRule,
  InitialStatePayload,
} from '../shared/types'
import type { AuthManager } from './auth'
import type { AppDatabase } from './database'
import type { SyncService } from './sync-service'
import type { WindowManager } from './window-manager'
import { ipcMain, shell } from 'electron'
import { IPC_CHANNELS } from '../shared/constants'

export interface IpcDependencies {
  db: AppDatabase
  auth: AuthManager
  syncService: SyncService
  getWindowManager: () => WindowManager
  refreshAuthAndGateway: () => Promise<AuthStatus>
  getAuthStatus: () => AuthStatus
}

export function registerIpcHandlers(deps: IpcDependencies): void {
  const { db, auth, syncService, getWindowManager } = deps

  ipcMain.handle(IPC_CHANNELS.getInitialState, (): InitialStatePayload => {
    const windowManager = getWindowManager()
    return {
      notifications: syncService.getNotifications(),
      dismissed: db.getDismissedLog(),
      settings: db.getSettings(),
      customRules: db.getCustomRules(),
      authStatus: deps.getAuthStatus(),
      syncStatus: syncService.getStatus(),
      layout: db.getWindowLayout(),
      browserState: windowManager.getBrowserState(),
      resolvedTheme: windowManager.getResolvedTheme(),
      hasTrafficLights: windowManager.hasTrafficLights(),
    }
  })

  ipcMain.handle(IPC_CHANNELS.syncNow, async (_event, force = true) => {
    await syncService.sync(Boolean(force))
  })

  ipcMain.handle(IPC_CHANNELS.refreshItem, async (_event, id: string) => {
    await syncService.refreshItem(id)
  })

  ipcMain.handle(IPC_CHANNELS.markRead, async (_event, id: string) => {
    await syncService.markRead(id)
  })

  ipcMain.handle(IPC_CHANNELS.markDone, async (_event, id: string) => {
    await syncService.markDone(id)
  })

  ipcMain.handle(IPC_CHANNELS.markManyDone, async (_event, ids: string[]) => {
    await syncService.markManyDone(ids)
  })

  ipcMain.handle(IPC_CHANNELS.unsubscribe, async (_event, id: string) => {
    await syncService.unsubscribe(id)
  })

  ipcMain.handle(IPC_CHANNELS.togglePin, (_event, id: string) => {
    return syncService.togglePin(id)
  })

  ipcMain.handle(IPC_CHANNELS.clearDismissedLog, () => {
    db.clearDismissedLog()
    getWindowManager().mainWindow.webContents.send(IPC_CHANNELS.eventDismissedUpdated, [])
  })

  ipcMain.handle(IPC_CHANNELS.updateSettings, (_event, partial: Partial<AppSettings>): AppSettings => {
    const current = db.getSettings()
    const next: AppSettings = {
      ...current,
      ...partial,
      presets: partial.presets
        ? {
            ...current.presets,
            ...partial.presets,
          }
        : current.presets,
    }
    db.saveSettings(next)

    const windowManager = getWindowManager()
    if (partial.theme !== undefined)
      windowManager.setThemeMode(next.theme)
    if (partial.injectMinimalCss !== undefined)
      windowManager.setInjectMinimalCss(next.injectMinimalCss)

    if (partial.autoDismissEnabled !== undefined || partial.dryRun !== undefined || partial.presets !== undefined)
      syncService.reEvaluateDryRunBadges()
    return next
  })

  ipcMain.handle(IPC_CHANNELS.saveCustomRules, (_event, rules: CustomRule[]): CustomRule[] => {
    db.saveCustomRules(rules)
    syncService.reEvaluateDryRunBadges()
    return rules
  })

  ipcMain.handle(IPC_CHANNELS.setManualToken, async (_event, token: string | null): Promise<AuthStatus> => {
    auth.saveManualToken(token)
    const status = await deps.refreshAuthAndGateway()
    if (status.configured)
      void syncService.sync(true)
    return status
  })

  ipcMain.handle(IPC_CHANNELS.refreshAuth, async (): Promise<AuthStatus> => {
    const status = await deps.refreshAuthAndGateway()
    if (status.configured)
      void syncService.sync(true)
    return status
  })

  ipcMain.handle(IPC_CHANNELS.openUrlInPane, (_event, url: string) => {
    getWindowManager().openUrl(url)
  })

  ipcMain.handle(IPC_CHANNELS.openExternalUrl, async (_event, url: string) => {
    if (url.startsWith('http://') || url.startsWith('https://'))
      await shell.openExternal(url)
  })

  ipcMain.handle(IPC_CHANNELS.browserNavigate, (_event, action: 'back' | 'forward' | 'reload') => {
    getWindowManager().navigate(action)
  })

  ipcMain.handle(IPC_CHANNELS.setBrowserLayout, (_event, bounds: BrowserBounds, visible: boolean) => {
    getWindowManager().setBrowserLayout(bounds, visible)
  })

  ipcMain.handle(IPC_CHANNELS.saveSidebarLayout, (_event, sidebarWidth: number, browserCollapsed: boolean) => {
    const current = db.getWindowLayout()
    db.saveWindowLayout({
      ...current,
      sidebarWidth: Math.round(sidebarWidth),
      browserCollapsed,
    })
  })
}
