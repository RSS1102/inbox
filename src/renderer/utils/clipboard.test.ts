import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyTextToClipboard } from './clipboard'

describe('copyTextToClipboard', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns false without touching clipboard for empty strings', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', {
      clipboard: { writeText },
    })

    expect(await copyTextToClipboard('')).toBe(false)
    expect(writeText).not.toHaveBeenCalled()
  })

  it('uses navigator.clipboard.writeText when available', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', {
      clipboard: { writeText },
    })

    expect(await copyTextToClipboard('https://github.com/nuxt/devtools/pull/1195')).toBe(true)
    expect(writeText).toHaveBeenCalledWith('https://github.com/nuxt/devtools/pull/1195')
  })

  it('falls back to document.execCommand when navigator.clipboard.writeText rejects', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('NotAllowedError'))
    vi.stubGlobal('navigator', {
      clipboard: { writeText },
    })

    const textarea = {
      value: '',
      style: {} as Record<string, string>,
      setAttribute: vi.fn(),
      focus: vi.fn(),
      select: vi.fn(),
      remove: vi.fn(),
    }
    const appendChild = vi.fn()
    const execCommand = vi.fn().mockReturnValue(true)

    vi.stubGlobal('document', {
      body: { appendChild },
      activeElement: null,
      createElement: vi.fn().mockReturnValue(textarea),
      execCommand,
    })

    expect(await copyTextToClipboard('https://github.com/nuxt/devtools/pull/1195')).toBe(true)
    expect(appendChild).toHaveBeenCalledWith(textarea)
    expect(textarea.value).toBe('https://github.com/nuxt/devtools/pull/1195')
    expect(textarea.select).toHaveBeenCalledOnce()
    expect(execCommand).toHaveBeenCalledWith('copy')
    expect(textarea.remove).toHaveBeenCalledOnce()
  })

  it('returns false gracefully when both clipboard API and fallback fail', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('Denied'))
    vi.stubGlobal('navigator', {
      clipboard: { writeText },
    })
    vi.stubGlobal('document', undefined)

    expect(await copyTextToClipboard('https://github.com/nuxt/devtools/pull/1195')).toBe(false)
  })
})
