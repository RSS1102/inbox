import type { RefinedGitHubExtensionState } from '../shared/types'
import type { ExtensionSessionLike, OptionsWindowLike } from './refined-github-extension'
import { Buffer } from 'node:buffer'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildChromeWebStoreCrxUrl,
  buildExtensionOptionsUrl,
  extractManifestOptionsPage,
  extractZipBufferToDirectory,
  extractZipFromCrx,
  REFINED_GITHUB_CHROME_STORE_ID,
  RefinedGitHubExtensionService,
  validateAndAdaptManifest,
} from './refined-github-extension'

const tempDirs: string[] = []

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'rgh-ext-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0)
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

interface ZipFixtureEntry {
  name: string
  content: Buffer | string
  method?: 0 | 8
}

function buildZipBuffer(entries: ZipFixtureEntry[]): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8')
    const rawBuf = Buffer.isBuffer(entry.content)
      ? entry.content
      : Buffer.from(entry.content, 'utf8')
    const method = entry.method ?? 8
    const dataBuf = method === 8
      ? deflateRawSync(rawBuf)
      : rawBuf

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034B50, 0)
    localHeader.writeUInt16LE(20, 4)
    localHeader.writeUInt16LE(0, 6)
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(0, 10)
    localHeader.writeUInt16LE(0, 12)
    localHeader.writeUInt32LE(0, 14)
    localHeader.writeUInt32LE(dataBuf.length, 18)
    localHeader.writeUInt32LE(rawBuf.length, 22)
    localHeader.writeUInt16LE(nameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28)

    localParts.push(localHeader, nameBuf, dataBuf)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014B50, 0)
    centralHeader.writeUInt16LE(20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(0, 8)
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0, 14)
    centralHeader.writeUInt32LE(0, 16)
    centralHeader.writeUInt32LE(dataBuf.length, 20)
    centralHeader.writeUInt32LE(rawBuf.length, 24)
    centralHeader.writeUInt16LE(nameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(0, 38)
    centralHeader.writeUInt32LE(offset, 42)

    centralParts.push(centralHeader, nameBuf)
    offset += localHeader.length + nameBuf.length + dataBuf.length
  }

  const centralDir = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054B50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralDir, eocd])
}

function wrapInCrx3(zipBuffer: Buffer, headerBytes = 32): Buffer {
  const header = Buffer.alloc(12 + headerBytes)
  header.write('Cr24', 0, 'ascii')
  header.writeUInt32LE(3, 4)
  header.writeUInt32LE(headerBytes, 8)
  return Buffer.concat([header, zipBuffer])
}

function wrapInCrx2(zipBuffer: Buffer, keyLen = 16, sigLen = 24): Buffer {
  const header = Buffer.alloc(16 + keyLen + sigLen)
  header.write('Cr24', 0, 'ascii')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(keyLen, 8)
  header.writeUInt32LE(sigLen, 12)
  return Buffer.concat([header, zipBuffer])
}

interface BuildCrxOptions {
  optionsPage?: string
  optionsUiPage?: string
  includeOptionsHtml?: boolean
}

function buildRefinedGitHubCrx(version: string, options: BuildCrxOptions = {}): Buffer {
  const manifest: Record<string, unknown> = {
    name: 'Refined GitHub',
    version,
    manifest_version: 3,
    permissions: [
      'storage',
      'scripting',
      'contextMenus',
      'activeTab',
      'alarms',
    ],
    background: {
      service_worker: 'assets/background.js',
      type: 'module',
      scripts: ['assets/background.js'],
    },
    content_scripts: [
      {
        run_at: 'document_start',
        matches: ['https://github.com/*'],
        css: ['assets/refined-github.css'],
        js: ['assets/content-script.js'],
      },
    ],
  }

  if (options.optionsPage !== undefined)
    manifest.options_page = options.optionsPage
  if (options.optionsUiPage !== undefined)
    manifest.options_ui = { page: options.optionsUiPage }

  const entries: ZipFixtureEntry[] = [
    {
      name: 'manifest.json',
      content: JSON.stringify(manifest),
      method: 8,
    },
    { name: 'assets/', content: '', method: 0 },
    { name: 'assets/background.js', content: 'console.log("bg");', method: 8 },
    { name: 'assets/content-script.js', content: 'document.documentElement.setAttribute("refined-github", "");', method: 8 },
    { name: 'assets/refined-github.css', content: ':root { --rgh-heat-color: #c24e00; }', method: 0 },
  ]

  if (options.includeOptionsHtml) {
    entries.push({
      name: 'assets/options.html',
      content: '<!doctype html><title>Refined GitHub options</title>',
      method: 8,
    })
  }

  return wrapInCrx3(buildZipBuffer(entries))
}

function createMockOptionsWindow() {
  let destroyed = false
  let minimized = false
  const closedListeners: Array<() => void> = []

  const emitClosed = () => {
    destroyed = true
    for (const listener of [...closedListeners])
      listener()
  }

  const win: OptionsWindowLike = {
    isDestroyed: vi.fn(() => destroyed),
    isMinimized: vi.fn(() => minimized),
    restore: vi.fn(() => {
      minimized = false
    }),
    show: vi.fn(),
    focus: vi.fn(),
    close: vi.fn(() => {
      if (!destroyed)
        emitClosed()
    }),
    loadURL: vi.fn(async () => {}),
    on: vi.fn((_event, listener) => {
      closedListeners.push(listener)
    }),
  }

  return {
    win,
    setMinimized: (value: boolean) => {
      minimized = value
    },
    emitClosed,
  }
}

function createMockSession() {
  const loaded = new Map<string, { id: string, name: string, version: string, path: string }>()
  let seq = 0

  const loadExtension = vi.fn(async (extPath: string) => {
    const manifest = JSON.parse(readFileSync(join(extPath, 'manifest.json'), 'utf8')) as { name: string, version: string }
    const id = `mock-ext-${++seq}`
    const info = {
      id,
      name: manifest.name,
      version: manifest.version,
      path: extPath,
    }
    loaded.set(id, info)
    return info
  })

  const removeExtension = vi.fn((id: string) => {
    loaded.delete(id)
  })

  const getAllExtensions = vi.fn(() => Array.from(loaded.values()))

  const mockSession: ExtensionSessionLike = {
    extensions: {
      loadExtension,
      removeExtension,
      getAllExtensions,
    },
  }

  return {
    mockSession,
    loaded,
    loadExtension,
    removeExtension,
    getAllExtensions,
  }
}

function createCrxResponse(crxBuffer: Buffer): Response {
  const body = crxBuffer.buffer.slice(crxBuffer.byteOffset, crxBuffer.byteOffset + crxBuffer.byteLength) as ArrayBuffer
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'application/x-chrome-extension' },
  })
}

describe('cRX & ZIP unpacking helpers', () => {
  it('builds the Chrome Web Store CRX3 update URL', () => {
    const url = buildChromeWebStoreCrxUrl('156.0.8078.159')
    expect(url).toContain('clients2.google.com/service/update2/crx')
    expect(url).toContain('prodversion=156.0.8078.159')
    expect(url).toContain('acceptformat=crx3')
    expect(url).toContain(REFINED_GITHUB_CHROME_STORE_ID)
  })

  it('strips CRX3 and CRX2 headers and rejects malformed CRX buffers', () => {
    const zip = buildZipBuffer([
      { name: 'hello.txt', content: 'world', method: 0 },
    ])

    expect(extractZipFromCrx(wrapInCrx3(zip)).equals(zip)).toBe(true)
    expect(extractZipFromCrx(wrapInCrx2(zip)).equals(zip)).toBe(true)

    expect(() => extractZipFromCrx(Buffer.from('short'))).toThrow('truncated')
    expect(() => extractZipFromCrx(Buffer.from('NOPE0123456789012345'))).toThrow('Invalid CRX header magic')

    const badVersion = Buffer.alloc(20)
    badVersion.write('Cr24', 0, 'ascii')
    badVersion.writeUInt32LE(99, 4)
    expect(() => extractZipFromCrx(badVersion)).toThrow('Unsupported CRX version')
  })

  it('extracts stored and deflated ZIP entries and blocks path traversal', () => {
    const dir = createTempDir()
    const zip = buildZipBuffer([
      { name: 'nested/a.txt', content: 'stored text', method: 0 },
      {
        name: 'nested/b.txt',
        content: 'deflated '.repeat(20),
        method: 8,
      },
    ])

    extractZipBufferToDirectory(zip, dir)
    expect(readFileSync(join(dir, 'nested/a.txt'), 'utf8')).toBe('stored text')
    expect(readFileSync(join(dir, 'nested/b.txt'), 'utf8')).toBe('deflated '.repeat(20))

    const traversalZip = buildZipBuffer([
      { name: '../escape.txt', content: 'nope', method: 0 },
    ])
    expect(() => extractZipBufferToDirectory(traversalZip, createTempDir())).toThrow('path traversal')

    const absoluteZip = buildZipBuffer([
      { name: '/etc/passwd', content: 'nope', method: 0 },
    ])
    expect(() => extractZipBufferToDirectory(absoluteZip, createTempDir())).toThrow('Absolute ZIP entry')
  })

  it('validates manifest.json, strips background.scripts, and preserves contextMenus permission', () => {
    const dir = createTempDir()
    const crx = buildRefinedGitHubCrx('26.12.12')
    extractZipBufferToDirectory(extractZipFromCrx(crx), dir)

    const summary = validateAndAdaptManifest(dir)
    expect(summary).toEqual({ name: 'Refined GitHub', version: '26.12.12' })

    const adapted = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as {
      background: Record<string, unknown>
      permissions: string[]
    }
    expect(adapted.background.service_worker).toBe('assets/background.js')
    expect('scripts' in adapted.background).toBe(false)
    expect(adapted.permissions).toContain('contextMenus')
  })
})

describe('refinedGitHubExtensionService', () => {
  it('downloads, unpacks, adapts, loads into persist:github, and reuses cache offline', async () => {
    const userDataDir = createTempDir()
    const { mockSession, loadExtension, removeExtension, loaded } = createMockSession()
    const crx = buildRefinedGitHubCrx('26.12.12')
    const fetchFn = vi.fn<typeof fetch>(async () => createCrxResponse(crx))
    const transitions: RefinedGitHubExtensionState[] = []

    const service = new RefinedGitHubExtensionService({
      userDataDir,
      getSession: () => mockSession,
      chromeVersion: '156.0.8078.159',
      fetchFn,
      onStateChange: state => transitions.push(state),
    })

    const installed = await service.syncEnabled(true)
    expect(installed.status).toBe('installed')
    expect(installed.enabled).toBe(true)
    expect(installed.version).toBe('26.12.12')
    expect(installed.extensionId).toBe('mock-ext-1')
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(loadExtension).toHaveBeenCalledWith(service.getInstallDir(), { allowFileAccess: false })
    expect(transitions.map(t => t.status)).toEqual(['installing', 'installed'])
    expect(existsSync(join(service.getInstallDir(), 'manifest.json'))).toBe(true)

    // Live disable unloads the extension but keeps cached files on disk
    const disabled = await service.syncEnabled(false)
    expect(disabled.status).toBe('disabled')
    expect(disabled.enabled).toBe(false)
    expect(disabled.version).toBe('26.12.12')
    expect(removeExtension).toHaveBeenCalledWith('mock-ext-1')
    expect(loaded.size).toBe(0)
    expect(existsSync(join(service.getInstallDir(), 'manifest.json'))).toBe(true)

    // Re-enabling loads from cache without hitting the network again
    const reEnabled = await service.syncEnabled(true)
    expect(reEnabled.status).toBe('installed')
    expect(reEnabled.version).toBe('26.12.12')
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(loadExtension).toHaveBeenCalledTimes(2)
  })

  it('reinstalls/updates atomically and preserves working install when offline update fails', async () => {
    const userDataDir = createTempDir()
    const { mockSession, loadExtension, removeExtension, loaded } = createMockSession()
    const fetchFn = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(createCrxResponse(buildRefinedGitHubCrx('26.11.6')))
      .mockRejectedValueOnce(new Error('Network offline'))
      .mockResolvedValueOnce(createCrxResponse(buildRefinedGitHubCrx('26.12.12')))

    const service = new RefinedGitHubExtensionService({
      userDataDir,
      getSession: () => mockSession,
      fetchFn,
    })

    const v1 = await service.syncEnabled(true)
    expect(v1.status).toBe('installed')
    expect(v1.version).toBe('26.11.6')

    // Offline update failure keeps v1 loaded and intact on disk
    const failedUpdate = await service.reinstall()
    expect(failedUpdate.status).toBe('error')
    expect(failedUpdate.error).toContain('Network offline')
    expect(failedUpdate.version).toBe('26.11.6')
    expect(loaded.size).toBe(1)
    expect(removeExtension).not.toHaveBeenCalled()

    // Subsequent update succeeds, swaps atomically, and reloads v2
    const v2 = await service.reinstall()
    expect(v2.status).toBe('installed')
    expect(v2.version).toBe('26.12.12')
    expect(removeExtension).toHaveBeenCalledWith('mock-ext-1')
    expect(loadExtension).toHaveBeenCalledTimes(2)
    expect(loaded.size).toBe(1)
  })

  it('fails gracefully when offline on first launch without leaving temp directories behind', async () => {
    const userDataDir = createTempDir()
    const { mockSession, loadExtension } = createMockSession()
    const fetchFn = vi.fn<typeof fetch>(async () => {
      throw new Error('ENOTFOUND clients2.google.com')
    })

    const service = new RefinedGitHubExtensionService({
      userDataDir,
      getSession: () => mockSession,
      fetchFn,
    })

    const result = await service.syncEnabled(true)
    expect(result.status).toBe('error')
    expect(result.enabled).toBe(true)
    expect(result.error).toContain('ENOTFOUND')
    expect(loadExtension).not.toHaveBeenCalled()
    expect(existsSync(service.getInstallDir())).toBe(false)
  })

  it('does not load the extension if disabled while initial download is still in flight', async () => {
    const userDataDir = createTempDir()
    const { mockSession, loadExtension, loaded } = createMockSession()

    let resolveFetch!: (res: Response) => void
    let markFetchStarted!: () => void
    const fetchStarted = new Promise<void>((resolve) => {
      markFetchStarted = resolve
    })
    const fetchFn = vi.fn<typeof fetch>(() => {
      markFetchStarted()
      return new Promise((resolve) => {
        resolveFetch = resolve
      })
    })

    const service = new RefinedGitHubExtensionService({
      userDataDir,
      getSession: () => mockSession,
      fetchFn,
    })

    const enablePromise = service.syncEnabled(true)
    await fetchStarted
    const disablePromise = service.syncEnabled(false)

    resolveFetch(createCrxResponse(buildRefinedGitHubCrx('26.12.12')))
    await enablePromise
    const finalState = await disablePromise

    expect(finalState.status).toBe('disabled')
    expect(finalState.enabled).toBe(false)
    expect(loadExtension).not.toHaveBeenCalled()
    expect(loaded.size).toBe(0)
  })

  it('extracts valid options_ui.page and options_page paths and rejects traversal or invalid schemes', () => {
    const dir = createTempDir()
    mkdirSync(join(dir, 'assets'), { recursive: true })
    writeFileSync(join(dir, 'assets/options.html'), '<title>Options</title>', 'utf8')
    writeFileSync(join(dir, 'assets/ui-options.html'), '<title>UI Options</title>', 'utf8')

    expect(extractManifestOptionsPage({ options_page: 'assets/options.html' }, dir)).toBe('assets/options.html')
    expect(extractManifestOptionsPage({ options_page: './assets/options.html' }, dir)).toBe('assets/options.html')
    expect(extractManifestOptionsPage({
      options_ui: { page: 'assets/ui-options.html' },
      options_page: 'assets/options.html',
    }, dir)).toBe('assets/ui-options.html')

    expect(buildExtensionOptionsUrl('abc123', 'assets/options.html')).toBe('chrome-extension://abc123/assets/options.html')

    // Missing file on disk
    expect(extractManifestOptionsPage({ options_page: 'assets/missing.html' }, dir)).toBeUndefined()
    // Path traversal, absolute path, query/hash, and URL schemes
    expect(extractManifestOptionsPage({ options_page: '../secret.html' }, dir)).toBeUndefined()
    expect(extractManifestOptionsPage({ options_page: 'assets/../../secret.html' }, dir)).toBeUndefined()
    expect(extractManifestOptionsPage({ options_page: '/assets/options.html' }, dir)).toBeUndefined()
    expect(extractManifestOptionsPage({ options_page: 'https://evil.example/options.html' }, dir)).toBeUndefined()
    expect(extractManifestOptionsPage({ options_page: 'javascript:alert(1)' }, dir)).toBeUndefined()
    expect(extractManifestOptionsPage({
      options_ui: { page: 'assets/options.html?foo=1' },
    }, dir)).toBeUndefined()
    expect(extractManifestOptionsPage({ options_page: 'assets/options.html#hash' }, dir)).toBeUndefined()
  })

  it('opens, focuses/restores, recreates after close, and closes the options window on disable or reinstall', async () => {
    const userDataDir = createTempDir()
    const { mockSession } = createMockSession()
    const createdWindows: Array<ReturnType<typeof createMockOptionsWindow>> = []
    const createOptionsWindow = vi.fn((_extensionId: string) => {
      const mockWin = createMockOptionsWindow()
      createdWindows.push(mockWin)
      return mockWin.win
    })
    const fetchFn = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(createCrxResponse(buildRefinedGitHubCrx('26.12.12', {
        optionsPage: 'assets/options.html',
        includeOptionsHtml: true,
      })))
      .mockResolvedValueOnce(createCrxResponse(buildRefinedGitHubCrx('26.12.13', {
        optionsUiPage: 'assets/options.html',
        includeOptionsHtml: true,
      })))

    const service = new RefinedGitHubExtensionService({
      userDataDir,
      getSession: () => mockSession,
      createOptionsWindow,
      fetchFn,
    })

    // Returns false safely when extension is not loaded
    expect(await service.openOptions()).toBe(false)
    expect(createOptionsWindow).not.toHaveBeenCalled()

    const installed = await service.syncEnabled(true)
    expect(installed.status).toBe('installed')
    expect(installed.hasOptionsPage).toBe(true)

    // Opens the dedicated options window at chrome-extension://<id>/<optionsPage>
    expect(await service.openOptions()).toBe(true)
    expect(createOptionsWindow).toHaveBeenCalledTimes(1)
    expect(createOptionsWindow).toHaveBeenCalledWith('mock-ext-1')
    expect(createdWindows[0].win.loadURL).toHaveBeenCalledWith('chrome-extension://mock-ext-1/assets/options.html')
    expect(createdWindows[0].win.focus).toHaveBeenCalledTimes(1)

    // Calling openOptions() again restores & focuses the existing window instead of opening a duplicate
    createdWindows[0].setMinimized(true)
    expect(await service.openOptions()).toBe(true)
    expect(createOptionsWindow).toHaveBeenCalledTimes(1)
    expect(createdWindows[0].win.restore).toHaveBeenCalledTimes(1)
    expect(createdWindows[0].win.focus).toHaveBeenCalledTimes(2)

    // Closing the window dereferences it so subsequent openOptions() creates a fresh window
    createdWindows[0].emitClosed()
    expect(await service.openOptions()).toBe(true)
    expect(createOptionsWindow).toHaveBeenCalledTimes(2)

    // Reinstalling unloads the old extension and closes any open options window
    await service.reinstall()
    expect(createdWindows[1].win.close).toHaveBeenCalledTimes(1)

    // Open again on the newly loaded extension id, then verify disabling closes it cleanly
    expect(await service.openOptions()).toBe(true)
    expect(createOptionsWindow).toHaveBeenLastCalledWith('mock-ext-2')
    expect(createdWindows[2].win.loadURL).toHaveBeenCalledWith('chrome-extension://mock-ext-2/assets/options.html')

    await service.syncEnabled(false)
    expect(createdWindows[2].win.close).toHaveBeenCalledTimes(1)
    expect(await service.openOptions()).toBe(false)
  })

  it('handles missing options page and loadURL failures safely', async () => {
    const userDataDir = createTempDir()
    const { mockSession } = createMockSession()
    const createOptionsWindow = vi.fn(() => createMockOptionsWindow().win)

    // First test extension without an options page
    const noOptionsService = new RefinedGitHubExtensionService({
      userDataDir,
      getSession: () => mockSession,
      createOptionsWindow,
      fetchFn: vi.fn<typeof fetch>(async () => createCrxResponse(buildRefinedGitHubCrx('26.12.12'))),
    })

    const stateWithoutOptions = await noOptionsService.syncEnabled(true)
    expect(stateWithoutOptions.hasOptionsPage).toBe(false)
    expect(await noOptionsService.openOptions()).toBe(false)
    expect(createOptionsWindow).not.toHaveBeenCalled()

    // Now test loadURL failure closes the window and returns false
    const failingDir = createTempDir()
    const failingWin = createMockOptionsWindow()
    vi.mocked(failingWin.win.loadURL).mockRejectedValueOnce(new Error('ERR_FAILED'))
    const failingService = new RefinedGitHubExtensionService({
      userDataDir: failingDir,
      getSession: () => mockSession,
      createOptionsWindow: () => failingWin.win,
      fetchFn: vi.fn<typeof fetch>(async () => createCrxResponse(buildRefinedGitHubCrx('26.12.12', {
        optionsPage: 'assets/options.html',
        includeOptionsHtml: true,
      }))),
    })

    await failingService.syncEnabled(true)
    expect(await failingService.openOptions()).toBe(false)
    expect(failingWin.win.close).toHaveBeenCalledTimes(1)
  })
})
