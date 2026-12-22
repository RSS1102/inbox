// @env node
import type { RefinedGitHubExtensionState } from '../shared/types'
import { Buffer } from 'node:buffer'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, normalize, resolve, sep } from 'node:path'
import process from 'node:process'
import { inflateRawSync } from 'node:zlib'

export const REFINED_GITHUB_CHROME_STORE_ID = 'hlepfoohegkhhmjieoechaddaejaokhf'

const CRX_MAGIC = 'Cr24'
const ZIP_LOCAL_FILE_HEADER_SIG = 0x04034B50
const ZIP_CENTRAL_DIR_HEADER_SIG = 0x02014B50
const ZIP_EOCD_SIG = 0x06054B50
const ZIP_MAX_COMMENT_LENGTH = 65_535
const ZIP_EOCD_MIN_SIZE = 22
const MAX_ZIP_ENTRIES = 5_000
const MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024
const DOWNLOAD_TIMEOUT_MS = 30_000

interface LoadedExtensionInfo {
  id: string
  name: string
  version: string
  path?: string
}

export interface ExtensionSessionLike {
  extensions: {
    loadExtension: (path: string, options?: { allowFileAccess: boolean }) => Promise<LoadedExtensionInfo>
    removeExtension: (extensionId: string) => void
    getAllExtensions?: () => LoadedExtensionInfo[]
  }
}

export interface OptionsWindowLike {
  isDestroyed: () => boolean
  isMinimized: () => boolean
  restore: () => void
  show: () => void
  focus: () => void
  close: () => void
  loadURL: (url: string) => Promise<void>
  on: (event: 'closed', listener: () => void) => void
}

export interface RefinedGitHubExtensionServiceOptions {
  userDataDir: string
  getSession: () => ExtensionSessionLike
  createOptionsWindow?: (extensionId: string) => OptionsWindowLike
  chromeVersion?: string
  fetchFn?: typeof fetch
  onStateChange?: (state: RefinedGitHubExtensionState) => void
}

interface ParsedManifest {
  manifest_version?: unknown
  name?: unknown
  version?: unknown
  options_page?: unknown
  options_ui?: { page?: unknown }
  background?: Record<string, unknown>
  content_scripts?: Array<{ js?: unknown, css?: unknown }>
  [key: string]: unknown
}

export interface ValidatedManifestSummary {
  name: string
  version: string
  optionsPage?: string
}

function formatErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim())
    return error.message.trim()
  const str = String(error ?? '').trim()
  return str || 'Failed to install Refined GitHub extension.'
}

export function buildChromeWebStoreCrxUrl(
  chromeVersion: string,
  extensionId: string = REFINED_GITHUB_CHROME_STORE_ID,
): string {
  const version = chromeVersion.trim() || '140.0.0.0'
  const query = `id=${extensionId}&uc`
  return `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=${encodeURIComponent(version)}&acceptformat=crx3&x=${encodeURIComponent(query)}`
}

export function extractZipFromCrx(crxBuffer: Buffer): Buffer {
  if (crxBuffer.length < 16)
    throw new Error('CRX archive is truncated.')

  const magic = crxBuffer.subarray(0, 4).toString('ascii')
  if (magic !== CRX_MAGIC)
    throw new Error(`Invalid CRX header magic: ${magic}`)

  const version = crxBuffer.readUInt32LE(4)
  let zipOffset: number

  if (version === 3) {
    const headerLength = crxBuffer.readUInt32LE(8)
    zipOffset = 12 + headerLength
  }
  else if (version === 2) {
    const publicKeyLength = crxBuffer.readUInt32LE(8)
    const signatureLength = crxBuffer.readUInt32LE(12)
    zipOffset = 16 + publicKeyLength + signatureLength
  }
  else {
    throw new Error(`Unsupported CRX version: ${version}`)
  }

  if (zipOffset + 4 > crxBuffer.length)
    throw new Error('CRX header length exceeds archive size.')

  const zipBuffer = crxBuffer.subarray(zipOffset)
  if (zipBuffer.readUInt32LE(0) !== ZIP_LOCAL_FILE_HEADER_SIG)
    throw new Error('CRX payload is not a valid ZIP archive.')

  return zipBuffer
}

function findEndOfCentralDirectory(zipBuffer: Buffer): number {
  if (zipBuffer.length < ZIP_EOCD_MIN_SIZE)
    throw new Error('ZIP archive is too small.')

  const minOffset = Math.max(0, zipBuffer.length - ZIP_EOCD_MIN_SIZE - ZIP_MAX_COMMENT_LENGTH)
  for (let offset = zipBuffer.length - ZIP_EOCD_MIN_SIZE; offset >= minOffset; offset--) {
    if (zipBuffer.readUInt32LE(offset) !== ZIP_EOCD_SIG)
      continue
    const commentLength = zipBuffer.readUInt16LE(offset + 20)
    if (offset + ZIP_EOCD_MIN_SIZE + commentLength === zipBuffer.length)
      return offset
  }

  throw new Error('ZIP End of Central Directory record not found.')
}

function resolveSafeExtractPath(destRoot: string, rawEntryName: string): string {
  if (!rawEntryName || rawEntryName.includes('\0'))
    throw new Error(`Unsafe ZIP entry name: ${rawEntryName}`)

  const normalizedSlashes = rawEntryName.replace(/\\/g, '/')
  if (normalizedSlashes.startsWith('/') || /^[a-z]:/i.test(normalizedSlashes))
    throw new Error(`Absolute ZIP entry path rejected: ${rawEntryName}`)

  const segments = normalizedSlashes.split('/').filter(Boolean)
  if (segments.includes('..'))
    throw new Error(`ZIP entry path traversal rejected: ${rawEntryName}`)

  const rootResolved = resolve(destRoot)
  const targetPath = resolve(rootResolved, normalize(normalizedSlashes))
  const rootPrefix = rootResolved.endsWith(sep)
    ? rootResolved
    : `${rootResolved}${sep}`

  if (targetPath !== rootResolved && !targetPath.startsWith(rootPrefix))
    throw new Error(`ZIP entry escapes destination directory: ${rawEntryName}`)

  return targetPath
}

function decompressZipEntry(
  zipBuffer: Buffer,
  localHeaderOffset: number,
  compressionMethod: number,
  compressedSize: number,
  uncompressedSize: number,
  entryName: string,
): Buffer {
  if (localHeaderOffset + 30 > zipBuffer.length)
    throw new Error(`Corrupt ZIP local header offset for ${entryName}.`)

  if (zipBuffer.readUInt32LE(localHeaderOffset) !== ZIP_LOCAL_FILE_HEADER_SIG)
    throw new Error(`Invalid ZIP local header signature for ${entryName}.`)

  const localNameLength = zipBuffer.readUInt16LE(localHeaderOffset + 26)
  const localExtraLength = zipBuffer.readUInt16LE(localHeaderOffset + 28)
  const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength
  const dataEnd = dataStart + compressedSize

  if (dataEnd > zipBuffer.length)
    throw new Error(`Truncated ZIP entry payload for ${entryName}.`)

  const compressedData = zipBuffer.subarray(dataStart, dataEnd)
  let output: Buffer

  if (compressionMethod === 0)
    output = Buffer.from(compressedData)
  else if (compressionMethod === 8)
    output = inflateRawSync(compressedData)
  else
    throw new Error(`Unsupported ZIP compression method ${compressionMethod} for ${entryName}.`)

  if (output.length !== uncompressedSize)
    throw new Error(`ZIP entry size mismatch for ${entryName}.`)

  return output
}

export function extractZipBufferToDirectory(zipBuffer: Buffer, destDir: string): void {
  const eocdOffset = findEndOfCentralDirectory(zipBuffer)
  const entryCount = zipBuffer.readUInt16LE(eocdOffset + 10)
  const cdSize = zipBuffer.readUInt32LE(eocdOffset + 12)
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16)

  if (entryCount > MAX_ZIP_ENTRIES)
    throw new Error(`ZIP archive exceeds maximum entry limit (${entryCount}).`)
  if (cdOffset + cdSize > zipBuffer.length)
    throw new Error('ZIP Central Directory bounds exceed archive size.')

  mkdirSync(destDir, { recursive: true })

  let cursor = cdOffset
  let totalUncompressedBytes = 0

  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > zipBuffer.length || zipBuffer.readUInt32LE(cursor) !== ZIP_CENTRAL_DIR_HEADER_SIG)
      throw new Error('Invalid ZIP Central Directory entry.')

    const compressionMethod = zipBuffer.readUInt16LE(cursor + 10)
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20)
    const uncompressedSize = zipBuffer.readUInt32LE(cursor + 24)
    const fileNameLength = zipBuffer.readUInt16LE(cursor + 28)
    const extraLength = zipBuffer.readUInt16LE(cursor + 30)
    const commentLength = zipBuffer.readUInt16LE(cursor + 32)
    const localHeaderOffset = zipBuffer.readUInt32LE(cursor + 42)

    const nameStart = cursor + 46
    const nameEnd = nameStart + fileNameLength
    if (nameEnd > zipBuffer.length)
      throw new Error('Truncated ZIP entry filename.')

    const rawName = zipBuffer.subarray(nameStart, nameEnd).toString('utf8')
    cursor = nameEnd + extraLength + commentLength

    const targetPath = resolveSafeExtractPath(destDir, rawName)
    if (rawName.endsWith('/')) {
      mkdirSync(targetPath, { recursive: true })
      continue
    }

    totalUncompressedBytes += uncompressedSize
    if (totalUncompressedBytes > MAX_UNCOMPRESSED_BYTES)
      throw new Error('ZIP archive exceeds maximum extracted size limit.')

    const content = decompressZipEntry(
      zipBuffer,
      localHeaderOffset,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      rawName,
    )

    mkdirSync(dirname(targetPath), { recursive: true })
    writeFileSync(targetPath, content)
  }
}

function pushNonEmptyStrings(target: string[], list: unknown): void {
  if (!Array.isArray(list))
    return
  for (const item of list) {
    if (typeof item === 'string' && item.trim())
      target.push(item)
  }
}

function collectDeclaredContentScriptAssets(manifest: ParsedManifest): string[] {
  const assets: string[] = []
  if (!Array.isArray(manifest.content_scripts))
    return assets

  for (const script of manifest.content_scripts) {
    pushNonEmptyStrings(assets, script.js)
    pushNonEmptyStrings(assets, script.css)
  }
  return assets
}

export function buildExtensionOptionsUrl(extensionId: string, optionsPage: string): string {
  return `chrome-extension://${extensionId}/${optionsPage.replace(/^\/+/, '')}`
}

export function extractManifestOptionsPage(manifest: ParsedManifest, extDir: string): string | undefined {
  const optionsUiPage = manifest.options_ui && typeof manifest.options_ui === 'object'
    ? manifest.options_ui.page
    : undefined
  const raw = typeof optionsUiPage === 'string' && optionsUiPage.trim()
    ? optionsUiPage
    : typeof manifest.options_page === 'string' && manifest.options_page.trim()
      ? manifest.options_page
      : undefined

  if (!raw)
    return undefined

  const trimmed = raw.trim()
  if (
    trimmed.includes('\0')
    || trimmed.includes('?')
    || trimmed.includes('#')
    || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)
  ) {
    return undefined
  }

  const normalizedSlashes = trimmed.replace(/\\/g, '/')
  if (normalizedSlashes.startsWith('/'))
    return undefined

  const segments = normalizedSlashes.split('/').filter(segment => segment && segment !== '.')
  if (segments.length === 0 || segments.includes('..'))
    return undefined

  const cleanRelative = segments.join('/')
  let resolvedPath: string
  try {
    resolvedPath = resolveSafeExtractPath(extDir, cleanRelative)
  }
  catch {
    return undefined
  }

  if (!existsSync(resolvedPath))
    return undefined

  return cleanRelative
}

/**
 * Validates the unpacked Refined GitHub manifest and applies the minimal Electron adaptation:
 * - Removes `background.scripts` (Firefox MV2 compatibility field that emits an Electron MV3 load warning).
 * - Keeps `'contextMenus'` in `permissions` intentionally: removing it causes Refined GitHub's
 *   `webext-tools-create-context-menu` helper to throw an uncaught rejection in Electron, whereas
 *   keeping it lets Refined GitHub detect `!chrome.contextMenus` and skip cleanly.
 */
export function validateAndAdaptManifest(extDir: string): ValidatedManifestSummary {
  const manifestPath = join(extDir, 'manifest.json')
  if (!existsSync(manifestPath))
    throw new Error('Extension archive is missing manifest.json.')

  let parsed: ParsedManifest
  try {
    parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as ParsedManifest
  }
  catch {
    throw new Error('Extension manifest.json is not valid JSON.')
  }

  if (parsed.manifest_version !== 3)
    throw new Error(`Expected Manifest V3 extension, received v${String(parsed.manifest_version)}.`)

  const name = typeof parsed.name === 'string'
    ? parsed.name.trim()
    : ''
  const version = typeof parsed.version === 'string'
    ? parsed.version.trim()
    : ''
  if (!name || !version)
    throw new Error('Extension manifest.json is missing name or version.')

  const declaredAssets = collectDeclaredContentScriptAssets(parsed)
  if (declaredAssets.length === 0)
    throw new Error('Extension manifest.json does not declare any content scripts.')

  for (const assetPath of declaredAssets) {
    const resolvedAsset = resolveSafeExtractPath(extDir, assetPath)
    if (!existsSync(resolvedAsset))
      throw new Error(`Extension asset missing from archive: ${assetPath}`)
  }

  if (parsed.background && typeof parsed.background === 'object' && 'scripts' in parsed.background) {
    const adaptedBackground = { ...parsed.background }
    delete adaptedBackground.scripts
    parsed.background = adaptedBackground
    writeFileSync(manifestPath, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8')
  }

  const optionsPage = extractManifestOptionsPage(parsed, extDir)
  return optionsPage
    ? { name, version, optionsPage }
    : { name, version }
}

function replaceDirectoryAtomically(sourceDir: string, targetDir: string): void {
  const parentDir = dirname(targetDir)
  mkdirSync(parentDir, { recursive: true })

  if (!existsSync(targetDir)) {
    renameSync(sourceDir, targetDir)
    return
  }

  const backupDir = join(parentDir, `.refined-github-backup-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  renameSync(targetDir, backupDir)
  try {
    renameSync(sourceDir, targetDir)
  }
  catch (error) {
    if (!existsSync(targetDir) && existsSync(backupDir))
      renameSync(backupDir, targetDir)
    throw error
  }
  rmSync(backupDir, { recursive: true, force: true })
}

export class RefinedGitHubExtensionService {
  private readonly extensionsRootDir: string
  private readonly installDir: string
  private readonly getSession: () => ExtensionSessionLike
  private readonly createOptionsWindow?: (extensionId: string) => OptionsWindowLike
  private readonly chromeVersion: string
  private readonly fetchFn: typeof fetch
  private readonly onStateChange?: (state: RefinedGitHubExtensionState) => void

  private state: RefinedGitHubExtensionState
  private desiredEnabled = false
  private loadedExtensionId: string | null = null
  private loadedOptionsPage: string | null = null
  private optionsWindow: OptionsWindowLike | null = null
  private operationQueue: Promise<RefinedGitHubExtensionState> = Promise.resolve({
    status: 'disabled',
    enabled: false,
  })

  constructor(options: RefinedGitHubExtensionServiceOptions) {
    this.extensionsRootDir = join(options.userDataDir, 'extensions')
    this.installDir = join(this.extensionsRootDir, 'refined-github')
    this.getSession = options.getSession
    this.createOptionsWindow = options.createOptionsWindow
    this.chromeVersion = options.chromeVersion ?? process.versions.chrome ?? '140.0.0.0'
    this.fetchFn = options.fetchFn ?? fetch
    this.onStateChange = options.onStateChange

    const cached = this.readInstalledManifest()
    this.state = {
      status: 'disabled',
      enabled: false,
      version: cached?.version,
      hasOptionsPage: cached
        ? Boolean(cached.optionsPage)
        : undefined,
    }
  }

  getInstallDir(): string {
    return this.installDir
  }

  getState(): RefinedGitHubExtensionState {
    return { ...this.state }
  }

  syncEnabled(enabled: boolean): Promise<RefinedGitHubExtensionState> {
    this.desiredEnabled = enabled
    return this.enqueue(async () => {
      if (!this.desiredEnabled)
        return this.disableExtension()
      return this.enableExtension(false)
    })
  }

  reinstall(): Promise<RefinedGitHubExtensionState> {
    this.desiredEnabled = true
    return this.enqueue(async () => {
      if (!this.desiredEnabled)
        return this.disableExtension()
      return this.enableExtension(true)
    })
  }

  async openOptions(): Promise<boolean> {
    if (!this.loadedExtensionId || this.state.status !== 'installed')
      return false

    const optionsPage = this.loadedOptionsPage ?? this.readInstalledManifest()?.optionsPage ?? null
    if (!optionsPage || !this.createOptionsWindow)
      return false

    if (this.optionsWindow && !this.optionsWindow.isDestroyed()) {
      if (this.optionsWindow.isMinimized())
        this.optionsWindow.restore()
      this.optionsWindow.show()
      this.optionsWindow.focus()
      return true
    }

    const extensionId = this.loadedExtensionId
    const optionsUrl = buildExtensionOptionsUrl(extensionId, optionsPage)
    const win = this.createOptionsWindow(extensionId)
    this.optionsWindow = win

    win.on('closed', () => {
      if (this.optionsWindow === win)
        this.optionsWindow = null
    })

    try {
      await win.loadURL(optionsUrl)
    }
    catch {
      if (this.optionsWindow === win)
        this.closeOptionsWindow()
      return false
    }

    if (this.optionsWindow !== win || win.isDestroyed())
      return false

    win.show()
    win.focus()
    return true
  }

  closeOptionsWindow(): void {
    const win = this.optionsWindow
    this.optionsWindow = null
    if (win && !win.isDestroyed()) {
      try {
        win.close()
      }
      catch {
        // ignore if already destroyed
      }
    }
  }

  private enqueue(task: () => Promise<RefinedGitHubExtensionState>): Promise<RefinedGitHubExtensionState> {
    const next = this.operationQueue
      .catch(() => this.getState())
      .then(task)
    this.operationQueue = next
    return next
  }

  private setState(next: RefinedGitHubExtensionState): RefinedGitHubExtensionState {
    this.state = { ...next }
    this.onStateChange?.(this.getState())
    return this.getState()
  }

  private readInstalledManifest(): ValidatedManifestSummary | null {
    try {
      return validateAndAdaptManifest(this.installDir)
    }
    catch {
      return null
    }
  }

  private unloadCurrentlyLoaded(): void {
    this.closeOptionsWindow()
    const ses = this.getSession()
    const targetIds = new Set<string>()
    if (this.loadedExtensionId)
      targetIds.add(this.loadedExtensionId)

    const loaded = ses.extensions.getAllExtensions?.() ?? []
    for (const ext of loaded) {
      if (ext.path && resolve(ext.path) === resolve(this.installDir))
        targetIds.add(ext.id)
    }

    for (const id of targetIds) {
      try {
        ses.extensions.removeExtension(id)
      }
      catch {
        // ignore if already removed
      }
    }
    this.loadedExtensionId = null
    this.loadedOptionsPage = null
  }

  private disableExtension(): RefinedGitHubExtensionState {
    this.unloadCurrentlyLoaded()
    const cached = this.readInstalledManifest()
    return this.setState({
      status: 'disabled',
      enabled: false,
      version: cached?.version,
      hasOptionsPage: cached
        ? Boolean(cached.optionsPage)
        : undefined,
    })
  }

  private async downloadAndStageExtension(): Promise<{ tempDir: string, summary: ValidatedManifestSummary }> {
    const url = buildChromeWebStoreCrxUrl(this.chromeVersion)
    const response = await this.fetchFn(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    })

    if (!response.ok)
      throw new Error(`Failed to download Refined GitHub (${response.status}).`)

    const crxBuffer = Buffer.from(await response.arrayBuffer())
    const zipBuffer = extractZipFromCrx(crxBuffer)

    mkdirSync(this.extensionsRootDir, { recursive: true })
    const tempDir = join(
      this.extensionsRootDir,
      `.refined-github-tmp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    )

    try {
      extractZipBufferToDirectory(zipBuffer, tempDir)
      const summary = validateAndAdaptManifest(tempDir)
      return { tempDir, summary }
    }
    catch (error) {
      rmSync(tempDir, { recursive: true, force: true })
      throw error
    }
  }

  private async enableExtension(forceDownload: boolean): Promise<RefinedGitHubExtensionState> {
    const existing = this.readInstalledManifest()

    if (!forceDownload && existing) {
      if (this.loadedExtensionId && this.state.status === 'installed' && this.state.version === existing.version)
        return this.getState()

      try {
        return await this.loadInstalledExtension(existing.version, existing.optionsPage)
      }
      catch (error) {
        return this.setState({
          status: 'error',
          enabled: true,
          version: existing.version,
          error: formatErrorMessage(error),
        })
      }
    }

    this.setState({
      status: 'installing',
      enabled: true,
      version: existing?.version,
      extensionId: this.loadedExtensionId ?? undefined,
      hasOptionsPage: this.loadedOptionsPage
        ? true
        : undefined,
    })

    let stagedDir: string | null = null
    try {
      const staged = await this.downloadAndStageExtension()
      stagedDir = staged.tempDir

      // Unload only after the new archive is verified so an offline update failure
      // leaves any previously loaded version intact.
      this.unloadCurrentlyLoaded()
      replaceDirectoryAtomically(stagedDir, this.installDir)
      stagedDir = null

      if (!this.desiredEnabled)
        return this.disableExtension()

      return await this.loadInstalledExtension(staged.summary.version, staged.summary.optionsPage)
    }
    catch (error) {
      if (!this.desiredEnabled)
        return this.disableExtension()

      return this.setState({
        status: 'error',
        enabled: true,
        version: existing?.version,
        extensionId: this.loadedExtensionId ?? undefined,
        hasOptionsPage: this.loadedOptionsPage
          ? true
          : undefined,
        error: formatErrorMessage(error),
      })
    }
    finally {
      if (stagedDir)
        rmSync(stagedDir, { recursive: true, force: true })
    }
  }

  private async loadInstalledExtension(
    version: string,
    optionsPage?: string,
  ): Promise<RefinedGitHubExtensionState> {
    this.unloadCurrentlyLoaded()
    const ses = this.getSession()
    const loaded = await ses.extensions.loadExtension(this.installDir, {
      allowFileAccess: false,
    })

    if (!this.desiredEnabled) {
      try {
        ses.extensions.removeExtension(loaded.id)
      }
      catch {
        // ignore if already removed
      }
      return this.disableExtension()
    }

    this.loadedExtensionId = loaded.id
    this.loadedOptionsPage = optionsPage ?? null
    return this.setState({
      status: 'installed',
      enabled: true,
      version: loaded.version || version,
      extensionId: loaded.id,
      hasOptionsPage: Boolean(this.loadedOptionsPage),
      updatedAt: new Date().toISOString(),
    })
  }
}
