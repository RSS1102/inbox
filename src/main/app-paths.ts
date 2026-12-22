// @env node
import { copyFileSync, existsSync, constants as fsConstants, mkdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { APP_DATA_DIR_NAME, APP_IDENTIFIER } from '../shared/constants'

export const APP_DATA_DIR_ENV = 'ANTFU_INBOX_DATA_DIR'
export const APP_DB_FILENAME = `${APP_IDENTIFIER}.sqlite`

const LEGACY_APP_DIR_NAMES = [
  'Inbox',
  'inbox',
  'Refined Notifications',
  'github-notifications',
  APP_IDENTIFIER,
] as const

const LEGACY_DB_FILENAMES = [
  'inbox.sqlite',
  'refined-notifications.sqlite',
  'notifications.sqlite',
] as const

const LEGACY_DIR_DB_FILENAMES = [
  APP_DB_FILENAME,
  ...LEGACY_DB_FILENAMES,
] as const

const SQLITE_SIDECAR_SUFFIXES = ['-wal', '-shm'] as const

export interface ElectronPathController {
  getPath: (name: 'appData' | 'userData') => string
  setPath: (name: string, path: string) => void
}

export interface ResolveAppDataDirOptions {
  env?: NodeJS.ProcessEnv
  homeDir?: string
}

export interface LegacyDatabaseCandidatesOptions {
  dataDir: string
  previousUserDataDir?: string
  appDataDir?: string
  homeDir?: string
  platform?: NodeJS.Platform
}

export interface MigrateLegacyDatabaseOptions extends LegacyDatabaseCandidatesOptions {
  legacyCandidates?: string[]
}

export interface ConfiguredAppDataPaths {
  dataDir: string
  databasePath: string
  previousUserDataDir?: string
  appDataDir?: string
}

export function resolveAppDataDir(options: ResolveAppDataDirOptions = {}): string {
  const env = options.env ?? process.env
  const homeDir = options.homeDir ?? homedir()
  const override = env[APP_DATA_DIR_ENV]?.trim()

  if (override) {
    if (override === '~')
      return homeDir
    if (override.startsWith('~/') || override.startsWith('~\\'))
      return join(homeDir, override.slice(2))
    return resolve(override)
  }

  return join(homeDir, APP_DATA_DIR_NAME)
}

export function resolveDatabasePath(dataDir: string): string {
  return join(dataDir, APP_DB_FILENAME)
}

function resolveDefaultAppDataDir(homeDir: string, platform: NodeJS.Platform): string {
  if (platform === 'darwin')
    return join(homeDir, 'Library', 'Application Support')
  if (platform === 'win32')
    return join(homeDir, 'AppData', 'Roaming')
  return join(homeDir, '.config')
}

export function getLegacyDatabaseCandidates(options: LegacyDatabaseCandidatesOptions): string[] {
  const homeDir = options.homeDir ?? homedir()
  const platform = options.platform ?? process.platform
  const appDataDir = options.appDataDir ?? resolveDefaultAppDataDir(homeDir, platform)
  const targetPath = resolve(resolveDatabasePath(options.dataDir))

  const candidates: string[] = []
  const seen = new Set<string>([targetPath])

  const addCandidate = (candidatePath: string): void => {
    const normalized = resolve(candidatePath)
    if (seen.has(normalized))
      return
    seen.add(normalized)
    candidates.push(normalized)
  }

  for (const filename of LEGACY_DB_FILENAMES)
    addCandidate(join(options.dataDir, filename))

  if (options.previousUserDataDir) {
    for (const filename of LEGACY_DIR_DB_FILENAMES)
      addCandidate(join(options.previousUserDataDir, filename))
  }

  for (const dirName of LEGACY_APP_DIR_NAMES) {
    const legacyDir = join(appDataDir, dirName)
    for (const filename of LEGACY_DIR_DB_FILENAMES)
      addCandidate(join(legacyDir, filename))
  }

  return candidates
}

function readCandidateMtimeMs(candidatePath: string): number | null {
  try {
    const mainStat = statSync(candidatePath)
    if (!mainStat.isFile() || mainStat.size === 0)
      return null

    let latestMtimeMs = mainStat.mtimeMs
    const walPath = `${candidatePath}-wal`
    if (existsSync(walPath)) {
      try {
        const walStat = statSync(walPath)
        if (walStat.isFile() && walStat.mtimeMs > latestMtimeMs)
          latestMtimeMs = walStat.mtimeMs
      }
      catch {
        // ignore unreadable WAL sidecar stat
      }
    }
    return latestMtimeMs
  }
  catch {
    return null
  }
}

export function migrateLegacyDatabaseIfNeeded(options: MigrateLegacyDatabaseOptions): string | null {
  const targetPath = resolve(resolveDatabasePath(options.dataDir))
  if (existsSync(targetPath))
    return null

  const rawCandidates = options.legacyCandidates ?? getLegacyDatabaseCandidates(options)
  const seen = new Set<string>([targetPath])
  let newest: { path: string, mtimeMs: number } | null = null

  for (const candidate of rawCandidates) {
    const normalized = resolve(candidate)
    if (seen.has(normalized))
      continue
    seen.add(normalized)

    const mtimeMs = readCandidateMtimeMs(normalized)
    if (mtimeMs === null)
      continue

    if (!newest || mtimeMs > newest.mtimeMs)
      newest = { path: normalized, mtimeMs }
  }

  if (!newest)
    return null

  try {
    mkdirSync(options.dataDir, { recursive: true })
    copyFileSync(newest.path, targetPath, fsConstants.COPYFILE_EXCL)
  }
  catch {
    return null
  }

  for (const suffix of SQLITE_SIDECAR_SUFFIXES) {
    const sidecarSource = `${newest.path}${suffix}`
    if (!existsSync(sidecarSource))
      continue
    try {
      copyFileSync(sidecarSource, `${targetPath}${suffix}`, fsConstants.COPYFILE_EXCL)
    }
    catch {
      // best-effort sidecar copy
    }
  }

  return newest.path
}

export function configureAppDataDir(
  electronApp: ElectronPathController,
  options: ResolveAppDataDirOptions = {},
): ConfiguredAppDataPaths {
  const previousUserDataDir = electronApp.getPath('userData')
  const appDataDir = electronApp.getPath('appData')
  const dataDir = resolveAppDataDir(options)

  mkdirSync(dataDir, { recursive: true })
  electronApp.setPath('userData', dataDir)
  electronApp.setPath('sessionData', dataDir)

  return {
    dataDir,
    databasePath: resolveDatabasePath(dataDir),
    previousUserDataDir,
    appDataDir,
  }
}
