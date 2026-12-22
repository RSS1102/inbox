import type { MenuItemConstructorOptions } from 'electron'
import type { ContextMenuInput, DevToolsShortcutInput } from './devtools'
import { describe, expect, it, vi } from 'vitest'
import {
  createApplicationMenuTemplate,
  createContextMenuTemplate,
  matchDevToolsShortcut,
} from './devtools'

function makeKeyInput(overrides: Partial<DevToolsShortcutInput> = {}): DevToolsShortcutInput {
  return {
    type: 'keyDown',
    key: '',
    code: '',
    control: false,
    meta: false,
    alt: false,
    shift: false,
    ...overrides,
  }
}

function makeContextParams(overrides: Partial<ContextMenuInput> = {}): ContextMenuInput {
  return {
    x: 42,
    y: 84,
    isEditable: false,
    selectionText: '',
    linkURL: '',
    editFlags: {
      canUndo: false,
      canRedo: false,
      canCut: false,
      canCopy: false,
      canPaste: false,
      canDelete: false,
      canSelectAll: true,
      canEditRichly: false,
    },
    ...overrides,
  }
}

describe('matchDevToolsShortcut', () => {
  it('matches Cmd+Option+I and Cmd+Option+Shift+I on macOS including dead-key output', () => {
    expect(matchDevToolsShortcut(
      makeKeyInput({
        meta: true,
        alt: true,
        key: 'ˆ',
        code: 'KeyI',
      }),
      'darwin',
    )).toBe('main')

    expect(matchDevToolsShortcut(
      makeKeyInput({
        meta: true,
        alt: true,
        shift: true,
        key: 'ˆ',
        code: 'KeyI',
      }),
      'darwin',
    )).toBe('browser')

    expect(matchDevToolsShortcut(
      makeKeyInput({
        control: true,
        shift: true,
        key: 'I',
        code: 'KeyI',
      }),
      'darwin',
    )).toBeNull()
  })

  it('matches Ctrl+Shift+I and Ctrl+Alt+Shift+I on Windows and Linux', () => {
    for (const platform of ['win32', 'linux'] as const) {
      expect(matchDevToolsShortcut(
        makeKeyInput({
          control: true,
          shift: true,
          key: 'I',
          code: 'KeyI',
        }),
        platform,
      )).toBe('main')

      expect(matchDevToolsShortcut(
        makeKeyInput({
          control: true,
          shift: true,
          alt: true,
          key: 'I',
          code: 'KeyI',
        }),
        platform,
      )).toBe('browser')

      expect(matchDevToolsShortcut(
        makeKeyInput({
          meta: true,
          alt: true,
          key: 'i',
          code: 'KeyI',
        }),
        platform,
      )).toBeNull()
    }
  })

  it('matches F12 and Shift+F12 across platforms and ignores keyUp or unrelated keys', () => {
    for (const platform of ['darwin', 'win32', 'linux'] as const) {
      expect(matchDevToolsShortcut(
        makeKeyInput({ key: 'F12', code: 'F12' }),
        platform,
      )).toBe('main')

      expect(matchDevToolsShortcut(
        makeKeyInput({ shift: true, key: 'F12', code: 'F12' }),
        platform,
      )).toBe('browser')
    }

    expect(matchDevToolsShortcut(
      makeKeyInput({ type: 'keyUp', key: 'F12', code: 'F12' }),
      'darwin',
    )).toBeNull()

    expect(matchDevToolsShortcut(
      makeKeyInput({ control: true, key: 'F12', code: 'F12' }),
      'win32',
    )).toBeNull()

    expect(matchDevToolsShortcut(
      makeKeyInput({ alt: true, key: '≈', code: 'KeyX' }),
      'darwin',
    )).toBeNull()
  })
})

describe('createApplicationMenuTemplate', () => {
  it('builds macOS app menu with Check for Updates and View menu with DevTools toggles', () => {
    const toggleMainDevTools = vi.fn()
    const toggleBrowserDevTools = vi.fn()
    const checkForUpdates = vi.fn()
    const template = createApplicationMenuTemplate(
      { toggleMainDevTools, toggleBrowserDevTools, checkForUpdates },
      'darwin',
      'Inbox',
    )

    expect(template[0]?.label).toBe('Inbox')
    const appSubmenu = template[0]!.submenu as MenuItemConstructorOptions[]
    const updateItem = appSubmenu.find(item => item.label === 'Check for Updates…')
    expect(updateItem).toBeDefined()
    updateItem?.click?.(undefined as never, undefined, undefined as never)
    expect(checkForUpdates).toHaveBeenCalledTimes(1)

    const viewMenu = template.find(item => item.label === 'View')
    expect(viewMenu).toBeDefined()

    const submenu = viewMenu!.submenu as MenuItemConstructorOptions[]
    const mainItem = submenu.find(item => item.label === 'Toggle Developer Tools')
    const browserItem = submenu.find(item => item.label === 'Toggle GitHub Pane Developer Tools')

    expect(mainItem?.accelerator).toBe('Alt+Command+I')
    expect(browserItem?.accelerator).toBe('Shift+Alt+Command+I')

    mainItem?.click?.(undefined as never, undefined, undefined as never)
    browserItem?.click?.(undefined as never, undefined, undefined as never)

    expect(toggleMainDevTools).toHaveBeenCalledTimes(1)
    expect(toggleBrowserDevTools).toHaveBeenCalledTimes(1)
  })

  it('uses Control+Shift+I accelerators and puts Check for Updates in Help menu on Windows/Linux', () => {
    const checkForUpdates = vi.fn()
    const template = createApplicationMenuTemplate(
      {
        toggleMainDevTools: vi.fn(),
        toggleBrowserDevTools: vi.fn(),
        checkForUpdates,
      },
      'linux',
    )

    expect(template[0]?.role).toBe('fileMenu')
    const helpMenu = template.find(item => item.role === 'help')
    expect(helpMenu).toBeDefined()
    const helpSubmenu = helpMenu!.submenu as MenuItemConstructorOptions[]
    const updateItem = helpSubmenu.find(item => item.label === 'Check for Updates…')
    expect(updateItem).toBeDefined()
    updateItem?.click?.(undefined as never, undefined, undefined as never)
    expect(checkForUpdates).toHaveBeenCalledTimes(1)

    const viewMenu = template.find(item => item.label === 'View')
    const submenu = viewMenu!.submenu as MenuItemConstructorOptions[]

    expect(submenu.find(item => item.label === 'Toggle Developer Tools')?.accelerator).toBe('Control+Shift+I')
    expect(submenu.find(item => item.label === 'Toggle GitHub Pane Developer Tools')?.accelerator).toBe('Control+Alt+Shift+I')
  })
})

describe('createContextMenuTemplate', () => {
  it('shows Inspect Element on plain clicks and forwards coordinates', () => {
    const inspectElement = vi.fn()
    const template = createContextMenuTemplate(makeContextParams({ x: 120, y: 240 }), {
      copyLink: vi.fn(),
      openExternal: vi.fn(),
      inspectElement,
    })

    expect(template).toHaveLength(1)
    expect(template[0].label).toBe('Inspect Element')
    template[0].click?.(undefined as never, undefined, undefined as never)
    expect(inspectElement).toHaveBeenCalledWith(120, 240)
  })

  it('includes link actions for http(s) links and ignores non-http links', () => {
    const copyLink = vi.fn()
    const openExternal = vi.fn()

    const httpTemplate = createContextMenuTemplate(
      makeContextParams({ linkURL: 'https://github.com/antfu/inbox' }),
      {
        copyLink,
        openExternal,
        inspectElement: vi.fn(),
      },
    )
    const copyItem = httpTemplate.find(item => item.label === 'Copy Link Address')
    const openItem = httpTemplate.find(item => item.label === 'Open Link in Browser')

    expect(copyItem).toBeDefined()
    expect(openItem).toBeDefined()
    copyItem?.click?.(undefined as never, undefined, undefined as never)
    openItem?.click?.(undefined as never, undefined, undefined as never)
    expect(copyLink).toHaveBeenCalledWith('https://github.com/antfu/inbox')
    expect(openExternal).toHaveBeenCalledWith('https://github.com/antfu/inbox')

    const jsTemplate = createContextMenuTemplate(
      makeContextParams({ linkURL: 'javascript:alert(1)' }),
      {
        copyLink,
        openExternal,
        inspectElement: vi.fn(),
      },
    )
    expect(jsTemplate.map(item => item.label)).toEqual(['Inspect Element'])
  })

  it('includes edit roles for editable fields and Copy for text selections', () => {
    const editableTemplate = createContextMenuTemplate(
      makeContextParams({
        isEditable: true,
        editFlags: {
          canUndo: true,
          canRedo: false,
          canCut: true,
          canCopy: true,
          canPaste: true,
          canDelete: false,
          canSelectAll: true,
          canEditRichly: false,
        },
      }),
      {
        copyLink: vi.fn(),
        openExternal: vi.fn(),
        inspectElement: vi.fn(),
      },
    )

    expect(editableTemplate.some(item => item.role === 'paste' && item.enabled === true)).toBe(true)
    expect(editableTemplate.some(item => item.role === 'redo' && item.enabled === false)).toBe(true)
    expect(editableTemplate.at(-1)?.label).toBe('Inspect Element')

    const selectionTemplate = createContextMenuTemplate(
      makeContextParams({ selectionText: 'hello' }),
      {
        copyLink: vi.fn(),
        openExternal: vi.fn(),
        inspectElement: vi.fn(),
      },
    )
    expect(selectionTemplate.map(item => item.role ?? item.label ?? item.type)).toEqual([
      'copy',
      'separator',
      'Inspect Element',
    ])
  })
})
