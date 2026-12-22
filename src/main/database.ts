// @env node
import type {
  AppSettings,
  CustomRule,
  DismissedEntry,
  NotificationItem,
  ThreadEnrichment,
  WindowLayoutState,
} from '../shared/types'
import { DatabaseSync } from 'node:sqlite'
import { DEFAULT_SETTINGS } from '../shared/constants'

const MAX_DISMISSED_LOG = 500

const DEFAULT_LAYOUT: WindowLayoutState = {
  width: 1440,
  height: 900,
  sidebarWidth: 360,
  browserCollapsed: false,
}

export class AppDatabase {
  private readonly db: DatabaseSync

  constructor(filename: string) {
    this.db = new DatabaseSync(filename)
    if (filename !== ':memory:')
      this.db.exec('PRAGMA journal_mode = WAL;')
    this.initSchema()
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS thread_enrichment (
        cache_key TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        fetched_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pins (
        notification_id TEXT PRIMARY KEY,
        pinned_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dismissed_log (
        id TEXT PRIMARY KEY,
        notification_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        dismissed_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_dismissed_at ON dismissed_log (dismissed_at DESC);
    `)
  }

  close(): void {
    this.db.close()
  }

  getKv(key: string): string | null {
    const row = this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined
    return row ? row.value : null
  }

  setKv(key: string, value: string): void {
    this.db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value)
  }

  deleteKv(key: string): void {
    this.db.prepare('DELETE FROM kv WHERE key = ?').run(key)
  }

  getSettings(): AppSettings {
    const raw = this.getKv('settings')
    if (!raw) {
      return {
        ...DEFAULT_SETTINGS,
        presets: { ...DEFAULT_SETTINGS.presets },
      }
    }

    try {
      const parsed = JSON.parse(raw) as Partial<AppSettings>
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        presets: {
          ...DEFAULT_SETTINGS.presets,
          ...parsed.presets,
          dependencyBotLogins: parsed.presets?.dependencyBotLogins
            ? [...parsed.presets.dependencyBotLogins]
            : [...DEFAULT_SETTINGS.presets.dependencyBotLogins],
        },
      }
    }
    catch {
      return {
        ...DEFAULT_SETTINGS,
        presets: { ...DEFAULT_SETTINGS.presets },
      }
    }
  }

  saveSettings(settings: AppSettings): void {
    this.setKv('settings', JSON.stringify(settings))
  }

  getCustomRules(): CustomRule[] {
    const raw = this.getKv('custom_rules')
    if (!raw)
      return []
    try {
      return JSON.parse(raw) as CustomRule[]
    }
    catch {
      return []
    }
  }

  saveCustomRules(rules: CustomRule[]): void {
    this.setKv('custom_rules', JSON.stringify(rules))
  }

  getWindowLayout(): WindowLayoutState {
    const raw = this.getKv('window_layout')
    if (!raw)
      return { ...DEFAULT_LAYOUT }
    try {
      return {
        ...DEFAULT_LAYOUT,
        ...(JSON.parse(raw) as Partial<WindowLayoutState>),
      }
    }
    catch {
      return { ...DEFAULT_LAYOUT }
    }
  }

  saveWindowLayout(layout: WindowLayoutState): void {
    this.setKv('window_layout', JSON.stringify(layout))
  }

  getPinnedIds(): Set<string> {
    const rows = this.db.prepare('SELECT notification_id FROM pins').all() as Array<{ notification_id: string }>
    return new Set(rows.map(r => r.notification_id))
  }

  setPinned(notificationId: string, pinned: boolean): void {
    if (pinned) {
      this.db.prepare('INSERT INTO pins (notification_id, pinned_at) VALUES (?, ?) ON CONFLICT(notification_id) DO NOTHING')
        .run(notificationId, new Date().toISOString())
    }
    else {
      this.db.prepare('DELETE FROM pins WHERE notification_id = ?').run(notificationId)
    }
  }

  getNotifications(): NotificationItem[] {
    const pinnedIds = this.getPinnedIds()
    const rows = this.db.prepare('SELECT payload FROM notifications ORDER BY updated_at DESC').all() as Array<{ payload: string }>
    const items: NotificationItem[] = []
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.payload) as NotificationItem
        parsed.pinned = pinnedIds.has(parsed.id)
        items.push(parsed)
      }
      catch {
        // skip corrupted row
      }
    }
    return items
  }

  replaceNotifications(items: NotificationItem[]): void {
    this.db.exec('BEGIN')
    try {
      this.db.exec('DELETE FROM notifications')
      const stmt = this.db.prepare('INSERT OR REPLACE INTO notifications (id, payload, updated_at) VALUES (?, ?, ?)')
      for (const item of items)
        stmt.run(item.id, JSON.stringify(item), item.updatedAt)
      this.db.exec('COMMIT')
    }
    catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  upsertNotification(item: NotificationItem): void {
    this.db.prepare('INSERT INTO notifications (id, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at')
      .run(item.id, JSON.stringify(item), item.updatedAt)
  }

  removeNotifications(ids: string[]): void {
    if (ids.length === 0)
      return
    this.db.exec('BEGIN')
    try {
      const stmt = this.db.prepare('DELETE FROM notifications WHERE id = ?')
      for (const id of ids)
        stmt.run(id)
      this.db.exec('COMMIT')
    }
    catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  getEnrichment(cacheKey: string): ThreadEnrichment | null {
    const row = this.db.prepare('SELECT payload FROM thread_enrichment WHERE cache_key = ?').get(cacheKey) as { payload: string } | undefined
    if (!row)
      return null
    try {
      return JSON.parse(row.payload) as ThreadEnrichment
    }
    catch {
      return null
    }
  }

  setEnrichment(cacheKey: string, enrichment: ThreadEnrichment): void {
    this.db.prepare('INSERT INTO thread_enrichment (cache_key, payload, fetched_at) VALUES (?, ?, ?) ON CONFLICT(cache_key) DO UPDATE SET payload = excluded.payload, fetched_at = excluded.fetched_at')
      .run(cacheKey, JSON.stringify(enrichment), enrichment.fetchedAt)
  }

  getDismissedLog(): DismissedEntry[] {
    const rows = this.db.prepare('SELECT payload FROM dismissed_log ORDER BY dismissed_at DESC LIMIT ?').all(MAX_DISMISSED_LOG) as Array<{ payload: string }>
    const entries: DismissedEntry[] = []
    for (const row of rows) {
      try {
        entries.push(JSON.parse(row.payload) as DismissedEntry)
      }
      catch {
        // skip corrupted row
      }
    }
    return entries
  }

  addDismissedEntries(entries: DismissedEntry[]): void {
    if (entries.length === 0)
      return
    this.db.exec('BEGIN')
    try {
      const stmt = this.db.prepare('INSERT INTO dismissed_log (id, notification_id, payload, dismissed_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, dismissed_at = excluded.dismissed_at')
      for (const entry of entries)
        stmt.run(entry.id, entry.notificationId, JSON.stringify(entry), entry.dismissedAt)
      this.db.prepare(`
        DELETE FROM dismissed_log
        WHERE id NOT IN (
          SELECT id FROM dismissed_log ORDER BY dismissed_at DESC LIMIT ?
        )
      `).run(MAX_DISMISSED_LOG)
      this.db.exec('COMMIT')
    }
    catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  clearDismissedLog(): void {
    this.db.exec('DELETE FROM dismissed_log')
  }
}
