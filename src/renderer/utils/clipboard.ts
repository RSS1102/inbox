// @env browser

function fallbackCopyText(text: string): boolean {
  if (typeof document === 'undefined' || !document.body)
    return false

  const activeElement = typeof HTMLElement !== 'undefined' && document.activeElement instanceof HTMLElement
    ? document.activeElement
    : null
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.top = '0'
  textarea.style.left = '0'
  textarea.style.opacity = '0'
  textarea.style.pointerEvents = 'none'

  document.body.appendChild(textarea)
  try {
    textarea.focus({ preventScroll: true })
    textarea.select()
    return document.execCommand('copy')
  }
  catch {
    return false
  }
  finally {
    textarea.remove()
    activeElement?.focus({ preventScroll: true })
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text)
    return false

  if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text)
      return true
    }
    catch {
      // Fall through to execCommand fallback
    }
  }

  return fallbackCopyText(text)
}
