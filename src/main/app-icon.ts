// @env node
import type { NativeImage } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { app, nativeImage } from 'electron'

export interface ResolveAppIconOptions {
  isPackaged: boolean
  resourcesPath: string
  appPath: string
  mainDir: string
  exists?: (path: string) => boolean
}

export function resolveAppIconPath(options: ResolveAppIconOptions): string | undefined {
  const checkExists = options.exists ?? existsSync
  const candidates = options.isPackaged
    ? [
        join(options.resourcesPath, 'icon.png'),
        join(options.appPath, 'build/icon.png'),
      ]
    : [
        join(options.appPath, 'build/icon.png'),
        join(options.mainDir, '../../build/icon.png'),
      ]

  return candidates.find(candidate => checkExists(candidate))
}

export function loadAppIcon(): NativeImage | undefined {
  const iconPath = resolveAppIconPath({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
    mainDir: import.meta.dirname,
  })
  if (!iconPath)
    return undefined

  const image = nativeImage.createFromPath(iconPath)
  return image.isEmpty()
    ? undefined
    : image
}
