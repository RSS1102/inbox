import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveAppIconPath } from './app-icon'

describe('resolveAppIconPath', () => {
  it('prefers resourcesPath/icon.png when packaged', () => {
    const resourcesIcon = join('/Applications/App.app/Contents/Resources', 'icon.png')
    const result = resolveAppIconPath({
      isPackaged: true,
      resourcesPath: '/Applications/App.app/Contents/Resources',
      appPath: '/Applications/App.app/Contents/Resources/app.asar',
      mainDir: '/Applications/App.app/Contents/Resources/app.asar/out/main',
      exists: path => path === resourcesIcon,
    })

    expect(result).toBe(resourcesIcon)
  })

  it('resolves build/icon.png from appPath or mainDir in development', () => {
    const appPathIcon = join('/workspace', 'build/icon.png')
    expect(resolveAppIconPath({
      isPackaged: false,
      resourcesPath: '/electron/resources',
      appPath: '/workspace',
      mainDir: '/workspace/out/main',
      exists: path => path === appPathIcon,
    })).toBe(appPathIcon)

    const mainDirIcon = join('/repo/out/main', '../../build/icon.png')
    expect(resolveAppIconPath({
      isPackaged: false,
      resourcesPath: '/electron/resources',
      appPath: '/repo/out/main',
      mainDir: '/repo/out/main',
      exists: path => path === mainDirIcon,
    })).toBe(mainDirIcon)
  })

  it('returns undefined when no candidate icon exists', () => {
    expect(resolveAppIconPath({
      isPackaged: false,
      resourcesPath: '/electron/resources',
      appPath: '/workspace',
      mainDir: '/workspace/out/main',
      exists: () => false,
    })).toBeUndefined()
  })
})
