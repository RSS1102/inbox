import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  APP_DATA_DIR_ENV,
  APP_DB_FILENAME,
  configureAppDataDir,
  getLegacyDatabaseCandidates,
  migrateLegacyDatabaseIfNeeded,
  resolveAppDataDir,
  resolveDatabasePath,
} from './app-paths'
import { AppDatabase } from './database'

const tempDirs: string[] = []

function makeTempDir(prefix = 'antfu-inbox-paths-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function writeFileWithMtime(filePath: string, content: string, mtimeSeconds: number): void {
  mkdirSync(join(filePath, '..'), { recursive: true })
  writeFileSync(filePath, content, 'utf-8')
  const date = new Date(mtimeSeconds * 1000)
  utimesSync(filePath, date, date)
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir)
      rmSync(dir, { recursive: true, force: true })
  }
})

describe('resolveAppDataDir', () => {
  it('defaults to ~/.antfu-inbox under the user home directory', () => {
    expect(resolveAppDataDir({
      env: {},
      homeDir: '/Users/tester',
    })).toBe('/Users/tester/.antfu-inbox')
  })

  it('respects ANTFU_INBOX_DATA_DIR absolute, tilde, and relative overrides', () => {
    expect(resolveAppDataDir({
      env: { [APP_DATA_DIR_ENV]: '  /tmp/custom-antfu-inbox  ' },
      homeDir: '/Users/tester',
    })).toBe('/tmp/custom-antfu-inbox')

    expect(resolveAppDataDir({
      env: { [APP_DATA_DIR_ENV]: '~/custom/inbox-data' },
      homeDir: '/Users/tester',
    })).toBe('/Users/tester/custom/inbox-data')

    expect(resolveAppDataDir({
      env: { [APP_DATA_DIR_ENV]: '~' },
      homeDir: '/Users/tester',
    })).toBe('/Users/tester')

    expect(resolveAppDataDir({
      env: { [APP_DATA_DIR_ENV]: 'relative-inbox-dir' },
      homeDir: '/Users/tester',
    })).toBe(resolve('relative-inbox-dir'))
  })

  it('falls back to ~/.antfu-inbox when ANTFU_INBOX_DATA_DIR is blank', () => {
    expect(resolveAppDataDir({
      env: { [APP_DATA_DIR_ENV]: '   ' },
      homeDir: '/Users/tester',
    })).toBe('/Users/tester/.antfu-inbox')
  })
})

describe('resolveDatabasePath', () => {
  it('places antfu-inbox.sqlite directly inside the data directory', () => {
    expect(APP_DB_FILENAME).toBe('antfu-inbox.sqlite')
    expect(resolveDatabasePath('/Users/tester/.antfu-inbox')).toBe('/Users/tester/.antfu-inbox/antfu-inbox.sqlite')
  })
})

describe('configureAppDataDir', () => {
  it('creates the shared directory and configures both userData and sessionData before app ready', () => {
    const root = makeTempDir()
    const targetDir = join(root, 'nested', '.antfu-inbox')
    const setPath = vi.fn()
    const mockApp = {
      getPath: vi.fn((name: 'appData' | 'userData') =>
        name === 'appData'
          ? join(root, 'Library', 'Application Support')
          : join(root, 'Library', 'Application Support', 'Inbox'),
      ),
      setPath,
    }

    const result = configureAppDataDir(mockApp, {
      env: { [APP_DATA_DIR_ENV]: targetDir },
      homeDir: root,
    })

    expect(existsSync(targetDir)).toBe(true)
    expect(setPath).toHaveBeenCalledTimes(2)
    expect(setPath).toHaveBeenNthCalledWith(1, 'userData', targetDir)
    expect(setPath).toHaveBeenNthCalledWith(2, 'sessionData', targetDir)
    expect(result).toEqual({
      dataDir: targetDir,
      databasePath: join(targetDir, 'antfu-inbox.sqlite'),
      previousUserDataDir: join(root, 'Library', 'Application Support', 'Inbox'),
      appDataDir: join(root, 'Library', 'Application Support'),
    })
  })
})

describe('migrateLegacyDatabaseIfNeeded', () => {
  it('returns null without creating a database when no legacy directories or files exist', () => {
    const homeDir = makeTempDir()
    const dataDir = join(homeDir, '.antfu-inbox')

    const migrated = migrateLegacyDatabaseIfNeeded({
      dataDir,
      homeDir,
      platform: 'darwin',
      previousUserDataDir: join(homeDir, 'missing-prev'),
    })

    expect(migrated).toBeNull()
    expect(existsSync(resolveDatabasePath(dataDir))).toBe(false)
  })

  it('migrates legacy inbox.sqlite in dataDir non-destructively when antfu-inbox.sqlite is absent', () => {
    const homeDir = makeTempDir()
    const dataDir = join(homeDir, '.antfu-inbox')
    const legacyDb = join(dataDir, 'inbox.sqlite')
    writeFileWithMtime(legacyDb, 'legacy-in-data-dir', 1_700_000_100)

    const migrated = migrateLegacyDatabaseIfNeeded({
      dataDir,
      homeDir,
      platform: 'darwin',
    })

    const targetPath = resolveDatabasePath(dataDir)
    expect(migrated).toBe(legacyDb)
    expect(readFileSync(targetPath, 'utf-8')).toBe('legacy-in-data-dir')
    expect(existsSync(legacyDb)).toBe(true)
  })

  it('chooses the most recently modified legacy SQLite file across macOS Application Support directories', () => {
    const homeDir = makeTempDir()
    const dataDir = join(homeDir, '.antfu-inbox')
    const appSupport = join(homeDir, 'Library', 'Application Support')

    const oldest = join(appSupport, 'github-notifications', 'notifications.sqlite')
    const middle = join(appSupport, 'Refined Notifications', 'refined-notifications.sqlite')
    const newest = join(appSupport, 'Inbox', 'inbox.sqlite')

    writeFileWithMtime(oldest, 'oldest-db', 1_700_000_100)
    writeFileWithMtime(middle, 'middle-db', 1_700_000_200)
    writeFileWithMtime(newest, 'newest-db', 1_700_000_300)

    const migrated = migrateLegacyDatabaseIfNeeded({
      dataDir,
      homeDir,
      platform: 'darwin',
    })

    expect(migrated).toBe(newest)
    expect(readFileSync(resolveDatabasePath(dataDir), 'utf-8')).toBe('newest-db')
    expect(existsSync(newest)).toBe(true)
  })

  it('considers -wal mtime when selecting the newest legacy database and copies sidecar files', () => {
    const homeDir = makeTempDir()
    const dataDir = join(homeDir, '.antfu-inbox')
    const appSupport = join(homeDir, 'Library', 'Application Support')

    const dbWithFreshWal = join(appSupport, 'Inbox', 'inbox.sqlite')
    const dbWithNewerMain = join(appSupport, 'Refined Notifications', 'inbox.sqlite')

    writeFileWithMtime(dbWithFreshWal, 'wal-main', 1_700_000_100)
    writeFileWithMtime(`${dbWithFreshWal}-wal`, 'wal-journal', 1_700_000_500)
    writeFileWithMtime(`${dbWithFreshWal}-shm`, 'wal-shm', 1_700_000_500)
    writeFileWithMtime(dbWithNewerMain, 'other-main', 1_700_000_300)

    const migrated = migrateLegacyDatabaseIfNeeded({
      dataDir,
      homeDir,
      platform: 'darwin',
    })

    const targetPath = resolveDatabasePath(dataDir)
    expect(migrated).toBe(dbWithFreshWal)
    expect(readFileSync(targetPath, 'utf-8')).toBe('wal-main')
    expect(readFileSync(`${targetPath}-wal`, 'utf-8')).toBe('wal-journal')
    expect(readFileSync(`${targetPath}-shm`, 'utf-8')).toBe('wal-shm')
  })

  it('never overwrites an existing antfu-inbox.sqlite even if a legacy database is newer', () => {
    const homeDir = makeTempDir()
    const dataDir = join(homeDir, '.antfu-inbox')
    const targetPath = resolveDatabasePath(dataDir)
    const legacyDb = join(homeDir, 'Library', 'Application Support', 'Inbox', 'inbox.sqlite')

    writeFileWithMtime(targetPath, 'existing-current-db', 1_700_000_100)
    writeFileWithMtime(legacyDb, 'newer-legacy-db', 1_700_000_999)

    const migrated = migrateLegacyDatabaseIfNeeded({
      dataDir,
      homeDir,
      platform: 'darwin',
    })

    expect(migrated).toBeNull()
    expect(readFileSync(targetPath, 'utf-8')).toBe('existing-current-db')
  })

  it('ignores zero-byte legacy files and migrates a real SQLite WAL database cleanly', () => {
    const homeDir = makeTempDir()
    const dataDir = join(homeDir, '.antfu-inbox')
    const appSupport = join(homeDir, 'Library', 'Application Support')

    const emptyLegacy = join(appSupport, 'github-notifications', 'inbox.sqlite')
    writeFileWithMtime(emptyLegacy, '', 1_700_000_999)

    const realLegacyDir = join(appSupport, 'Inbox')
    mkdirSync(realLegacyDir, { recursive: true })
    const realLegacyPath = join(realLegacyDir, 'inbox.sqlite')

    const legacyDb = new AppDatabase(realLegacyPath)
    legacyDb.setPinned('notif-42', true)
    legacyDb.saveCustomRules([
      {
        id: 'rule-1',
        name: 'Auto-dismiss bots',
        enabled: true,
        repoPattern: 'antfu/*',
        action: 'markDone',
      },
    ])
    legacyDb.close()

    const migrated = migrateLegacyDatabaseIfNeeded({
      dataDir,
      homeDir,
      platform: 'darwin',
    })

    expect(migrated).toBe(realLegacyPath)

    const migratedDb = new AppDatabase(resolveDatabasePath(dataDir))
    try {
      expect(migratedDb.getPinnedIds().has('notif-42')).toBe(true)
      expect(migratedDb.getCustomRules()).toHaveLength(1)
      expect(migratedDb.getCustomRules()[0]?.id).toBe('rule-1')
    }
    finally {
      migratedDb.close()
    }
  })

  it('excludes the target database path from generated legacy candidates', () => {
    const homeDir = makeTempDir()
    const dataDir = join(homeDir, '.antfu-inbox')
    const targetPath = resolve(resolveDatabasePath(dataDir))

    const candidates = getLegacyDatabaseCandidates({
      dataDir,
      homeDir,
      platform: 'darwin',
      previousUserDataDir: dataDir,
    })

    expect(candidates).not.toContain(targetPath)
    expect(candidates).toContain(resolve(join(dataDir, 'inbox.sqlite')))
    expect(candidates).toContain(resolve(join(homeDir, 'Library', 'Application Support', 'Inbox', 'inbox.sqlite')))
    expect(candidates).toContain(resolve(join(homeDir, 'Library', 'Application Support', 'Refined Notifications', 'refined-notifications.sqlite')))
    expect(candidates).toContain(resolve(join(homeDir, 'Library', 'Application Support', 'github-notifications', 'notifications.sqlite')))
  })
})
