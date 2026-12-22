import type { RefinedGitHubUserscriptSettings } from '../shared/types'
import type { UserscriptWebContentsTarget } from './refined-github-userscript'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import {
  areAllUserscriptFeaturesEnabled,
  DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS,
  isAnyUserscriptFeatureEnabled,
  mergeRefinedGitHubUserscriptSettings,
  REFINED_GITHUB_USERSCRIPT_FEATURES,
  setAllUserscriptFeatures,
} from '../shared/refined-github-userscript'
import {
  buildUserscriptBootstrapScript,
  buildUserscriptCss,
  buildUserscriptUpdateScript,
  RefinedGitHubUserscriptController,
  shouldInjectRefinedGitHubUserscript,
} from './refined-github-userscript'

function createStorageMock() {
  const store = new Map<string, string>()
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value))
    },
    removeItem: (key: string) => {
      store.delete(key)
    },
    clear: () => store.clear(),
  }
}

interface MockNode {
  tagName: string
  className: string
  classList: {
    add: (...names: string[]) => void
    remove: (...names: string[]) => void
    toggle: (name: string, force?: boolean) => boolean
    contains: (name: string) => boolean
    [Symbol.iterator]: () => IterableIterator<string>
  }
  attributes: Map<string, string>
  style: Record<string, string>
  children: MockNode[]
  parentElement: MockNode | null
  textContent: string
  href?: string
  src?: string
  type?: string
  checked?: boolean
  clicked: number
  scrolledIntoView: number
  listeners: Map<string, Set<(...args: unknown[]) => void>>
  getAttribute: (name: string) => string | null
  setAttribute: (name: string, value: string) => void
  removeAttribute: (name: string) => void
  hasAttribute: (name: string) => boolean
  append: (...nodes: Array<MockNode | string>) => void
  prepend: (...nodes: Array<MockNode | string>) => void
  after: (node: MockNode) => void
  remove: () => void
  cloneNode: () => MockNode
  click: () => void
  scrollIntoView: () => void
  addEventListener: (type: string, fn: (...args: unknown[]) => void) => void
  removeEventListener: (type: string, fn: (...args: unknown[]) => void) => void
  querySelector: (selector: string) => MockNode | null
  querySelectorAll: (selector: string) => MockNode[]
  closest: (selector: string) => MockNode | null
  matches: (selector: string) => boolean
  nextElementSibling: MockNode | null
}

function createMockElement(tagName: string, attrs: Record<string, string> = {}): MockNode {
  const classes = new Set<string>((attrs.class ?? '').split(/\s+/).filter(Boolean))
  const attributes = new Map<string, string>(Object.entries(attrs))
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>()

  const node: MockNode = {
    tagName: tagName.toUpperCase(),
    get className() {
      return [...classes].join(' ')
    },
    set className(val: string) {
      classes.clear()
      for (const name of val.split(/\s+/).filter(Boolean))
        classes.add(name)
    },
    classList: {
      add: (...names: string[]) => {
        for (const name of names)
          classes.add(name)
      },
      remove: (...names: string[]) => {
        for (const name of names)
          classes.delete(name)
      },
      toggle: (name: string, force?: boolean) => {
        const shouldAdd = force ?? !classes.has(name)
        if (shouldAdd)
          classes.add(name)
        else
          classes.delete(name)
        return shouldAdd
      },
      contains: (name: string) => classes.has(name),
      [Symbol.iterator]: () => classes.values(),
    },
    attributes,
    style: {},
    children: [],
    parentElement: null,
    textContent: '',
    href: attrs.href,
    src: attrs.src,
    clicked: 0,
    scrolledIntoView: 0,
    listeners,
    getAttribute(name: string) {
      if (name === 'class')
        return node.className
      return attributes.get(name) ?? null
    },
    setAttribute(name: string, value: string) {
      if (name === 'class') {
        node.className = value
        return
      }
      attributes.set(name, value)
    },
    removeAttribute(name: string) {
      attributes.delete(name)
    },
    hasAttribute(name: string) {
      return attributes.has(name)
    },
    append(...items: Array<MockNode | string>) {
      for (const item of items) {
        if (typeof item === 'string') {
          node.textContent += item
        }
        else {
          item.parentElement = node
          node.children.push(item)
        }
      }
    },
    prepend(...items: Array<MockNode | string>) {
      for (const item of items.reverse()) {
        if (typeof item !== 'string') {
          item.parentElement = node
          node.children.unshift(item)
        }
      }
    },
    after(sibling: MockNode) {
      if (!node.parentElement)
        return
      const idx = node.parentElement.children.indexOf(node)
      if (idx === -1)
        return
      sibling.parentElement = node.parentElement
      node.parentElement.children.splice(idx + 1, 0, sibling)
    },
    remove() {
      if (!node.parentElement)
        return
      const idx = node.parentElement.children.indexOf(node)
      if (idx !== -1)
        node.parentElement.children.splice(idx, 1)
      node.parentElement = null
    },
    cloneNode() {
      const cloned = createMockElement(node.tagName, Object.fromEntries(attributes.entries()))
      cloned.className = node.className
      cloned.textContent = node.textContent
      return cloned
    },
    click() {
      node.clicked++
      for (const fn of listeners.get('click') ?? []) {
        fn({
          target: node,
          preventDefault() {},
          stopPropagation() {},
        })
      }
    },
    scrollIntoView() {
      node.scrolledIntoView++
    },
    addEventListener(type: string, fn: (...args: unknown[]) => void) {
      let set = listeners.get(type)
      if (!set) {
        set = new Set()
        listeners.set(type, set)
      }
      set.add(fn)
    },
    removeEventListener(type: string, fn: (...args: unknown[]) => void) {
      listeners.get(type)?.delete(fn)
    },
    matches(selector: string) {
      return matchSimpleSelector(node, selector)
    },
    querySelector(selector: string) {
      return node.querySelectorAll(selector)[0] ?? null
    },
    querySelectorAll(selector: string) {
      const results: MockNode[] = []
      const visit = (current: MockNode): void => {
        for (const child of current.children) {
          if (matchSimpleSelector(child, selector))
            results.push(child)
          visit(child)
        }
      }
      visit(node)
      return results
    },
    closest(selector: string) {
      let current: MockNode | null = node
      while (current) {
        if (matchSimpleSelector(current, selector))
          return current
        current = current.parentElement
      }
      return null
    },
    get nextElementSibling() {
      if (!node.parentElement)
        return null
      const idx = node.parentElement.children.indexOf(node)
      return idx !== -1
        ? (node.parentElement.children[idx + 1] ?? null)
        : null
    },
  }

  return node
}

function matchesAttrFilters(node: MockNode, selector: string): { matched: boolean, remaining: string } {
  let remaining = selector
  for (const match of selector.matchAll(/\[([^=\]]+)(?:=(?:"([^"]*)"|([^\]]*)))?\]/g)) {
    const [, attrName, quotedVal, unquotedVal] = match
    const attrVal = quotedVal ?? unquotedVal
    const ok = attrVal !== undefined
      ? node.getAttribute(attrName) === attrVal
      : node.hasAttribute(attrName)
    if (!ok)
      return { matched: false, remaining }
    remaining = remaining.replace(match[0], '')
  }
  return { matched: true, remaining }
}

function matchesSelectorPart(node: MockNode, part: string): boolean {
  if (part.startsWith('.'))
    return node.classList.contains(part.slice(1))
  if (part.startsWith('#'))
    return node.getAttribute('id') === part.slice(1)
  return node.tagName === part.toUpperCase()
}

function matchSingleCompound(node: MockNode, selector: string): boolean {
  const trimmed = selector.trim()
  if (!trimmed)
    return false

  const attrResult = matchesAttrFilters(node, trimmed)
  if (!attrResult.matched)
    return false

  const parts = attrResult.remaining.split(/(?=[.#])/).filter(Boolean)
  return parts.every(part => matchesSelectorPart(node, part))
}

function matchSimpleSelector(node: MockNode, selector: string): boolean {
  const tokens = selector.trim().split(/\s+/)
  if (tokens.length === 1)
    return matchSingleCompound(node, tokens[0])

  const last = tokens[tokens.length - 1]
  if (!matchSingleCompound(node, last))
    return false

  let current = node.parentElement
  let idx = tokens.length - 2
  while (current && idx >= 0) {
    if (tokens[idx] === '>') {
      idx--
      if (!matchSingleCompound(current, tokens[idx]))
        return false
      idx--
      current = current.parentElement
    }
    else if (matchSingleCompound(current, tokens[idx])) {
      idx--
      current = current.parentElement
    }
    else {
      current = current.parentElement
    }
  }
  return idx < 0
}

function createDomSandbox(initialUrl: string) {
  const documentElement = createMockElement('html')
  const body = createMockElement('body')
  documentElement.append(body)

  const docListeners = new Map<string, Set<(...args: unknown[]) => void>>()
  const winListeners = new Map<string, Set<(...args: unknown[]) => void>>()
  const localStorage = createStorageMock()
  const sessionStorage = createStorageMock()
  const closeSpy = vi.fn()

  const location = {
    href: initialUrl,
    get origin() {
      return new URL(location.href).origin
    },
    get pathname() {
      return new URL(location.href).pathname
    },
    set pathname(next: string) {
      const parsed = new URL(location.href)
      parsed.pathname = next
      location.href = parsed.href
    },
    get search() {
      return new URL(location.href).search
    },
    reload: vi.fn(),
  }

  const documentObj = {
    documentElement,
    body,
    visibilityState: 'visible',
    activeElement: null,
    createElement: (tag: string) => createMockElement(tag),
    createElementNS: (_ns: string, tag: string) => createMockElement(tag),
    createTextNode: (text: string) => text,
    querySelector: (sel: string) => documentElement.querySelector(sel),
    querySelectorAll: (sel: string) => documentElement.querySelectorAll(sel),
    addEventListener(type: string, fn: (...args: unknown[]) => void) {
      let set = docListeners.get(type)
      if (!set) {
        set = new Set()
        docListeners.set(type, set)
      }
      set.add(fn)
    },
    removeEventListener(type: string, fn: (...args: unknown[]) => void) {
      docListeners.get(type)?.delete(fn)
    },
  }

  const sandbox: Record<string, unknown> = {
    URL,
    URLSearchParams,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Date,
    Math,
    JSON,
    Promise,
    setTimeout,
    clearTimeout,
    document: documentObj,
    location,
    localStorage,
    sessionStorage,
    close: closeSpy,
    history: {
      pushState(_state: unknown, _title: string, url?: string) {
        if (url)
          location.href = new URL(url, location.href).href
      },
      replaceState(_state: unknown, _title: string, url?: string) {
        if (url)
          location.href = new URL(url, location.href).href
      },
    },
    addEventListener(type: string, fn: (...args: unknown[]) => void) {
      let set = winListeners.get(type)
      if (!set) {
        set = new Set()
        winListeners.set(type, set)
      }
      set.add(fn)
    },
    removeEventListener(type: string, fn: (...args: unknown[]) => void) {
      winListeners.get(type)?.delete(fn)
    },
  }
  sandbox.globalThis = sandbox

  const context = vm.createContext(sandbox)

  return {
    sandbox,
    documentElement,
    body,
    documentObj,
    docListeners,
    winListeners,
    localStorage,
    location,
    closeSpy,
    evalScript: (code: string) => vm.runInContext(code, context),
  }
}

describe('refined GitHub userscript shared registry & defaults', () => {
  it('enables lightbox and last-read by default, disables notifications by default, and merges partial overrides safely', () => {
    expect(REFINED_GITHUB_USERSCRIPT_FEATURES.map(f => f.id)).toEqual([
      'image-lightbox',
      'last-read',
      'notifications',
    ])

    expect(DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS.imageLightbox).toBe(true)
    expect(DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS.lastRead).toBe(true)
    expect(DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS.notifications).toBe(false)

    expect(isAnyUserscriptFeatureEnabled(DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS)).toBe(true)
    expect(areAllUserscriptFeaturesEnabled(DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS)).toBe(false)

    const allOn = setAllUserscriptFeatures(DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS, true)
    expect(isAnyUserscriptFeatureEnabled(allOn)).toBe(true)
    expect(areAllUserscriptFeaturesEnabled(allOn)).toBe(true)

    const allOff = setAllUserscriptFeatures(DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS, false)
    expect(isAnyUserscriptFeatureEnabled(allOff)).toBe(false)
    expect(areAllUserscriptFeaturesEnabled(allOff)).toBe(false)

    const merged = mergeRefinedGitHubUserscriptSettings({ lastRead: false })
    expect(merged.imageLightbox).toBe(true)
    expect(merged.lastRead).toBe(false)
    expect(merged.notifications).toBe(false)
  })
})

describe('shouldInjectRefinedGitHubUserscript', () => {
  it('allows regular github.com pages and skips auth, SAML, subdomains, and external URLs', () => {
    expect(shouldInjectRefinedGitHubUserscript('https://github.com/antfu/unocss/pull/123')).toBe(true)
    expect(shouldInjectRefinedGitHubUserscript('https://github.com/notifications')).toBe(true)
    expect(shouldInjectRefinedGitHubUserscript('https://github.com/antfu/unocss/issues/1')).toBe(true)

    expect(shouldInjectRefinedGitHubUserscript('https://github.com/login')).toBe(false)
    expect(shouldInjectRefinedGitHubUserscript('https://github.com/sessions/two-factor/app')).toBe(false)
    expect(shouldInjectRefinedGitHubUserscript('https://github.com/orgs/nuxt/sso')).toBe(false)
    expect(shouldInjectRefinedGitHubUserscript('https://github.com/enterprises/acme/saml/consume')).toBe(false)
    expect(shouldInjectRefinedGitHubUserscript('https://gist.github.com/antfu/123')).toBe(false)
    expect(shouldInjectRefinedGitHubUserscript('https://accounts.google.com/o/oauth2/auth')).toBe(false)
    expect(shouldInjectRefinedGitHubUserscript('')).toBe(false)
    expect(shouldInjectRefinedGitHubUserscript('about:blank')).toBe(false)
  })
})

describe('buildUserscriptCss', () => {
  it('includes enabled feature stylesheets and omits disabled ones', () => {
    const defaultCss = buildUserscriptCss(DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS)
    expect(defaultCss).toContain('.rgu-image-lightbox')
    expect(defaultCss).not.toContain('.notifications-v2')

    const allCss = buildUserscriptCss(setAllUserscriptFeatures(DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS, true))
    expect(allCss).toContain('.rgu-image-lightbox')
    expect(allCss).toContain('.notifications-v2 .js-check-all-container')
    expect(allCss).toContain('.js-notification-shelf')
    expect(allCss).toContain('.js-notifications-blankslate picture')

    const notifWithoutSubOptions = buildUserscriptCss({
      ...DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS,
      imageLightbox: false,
      notifications: true,
      notificationsHideCheckbox: false,
      notificationsEnhanceShelf: false,
      notificationsHideEmptyInboxImage: false,
    })
    expect(notifWithoutSubOptions).not.toContain('.rgu-image-lightbox')
    expect(notifWithoutSubOptions).toContain('.notifications-v2')
    expect(notifWithoutSubOptions).not.toContain('.js-notification-shelf')
    expect(notifWithoutSubOptions).not.toContain('.js-notifications-blankslate')

    const none = buildUserscriptCss(setAllUserscriptFeatures(DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS, false))
    expect(none).toBe('')
  })
})

describe('userscript runtime execution', () => {
  it('generates syntactically valid bootstrap and update scripts', () => {
    const bootstrap = buildUserscriptBootstrapScript(DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS)
    const update = buildUserscriptUpdateScript(DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS)
    expect(() => new vm.Script(bootstrap)).not.toThrow()
    expect(() => new vm.Script(update)).not.toThrow()
  })

  it('bootstraps idempotently and toggles imageLightbox live without leaking listeners', () => {
    const dom = createDomSandbox('https://github.com/antfu/unocss/pull/42')
    const bootstrap = buildUserscriptBootstrapScript(DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS)

    dom.evalScript(bootstrap)
    expect(dom.documentElement.classList.contains('rgu-image-lightbox-active')).toBe(true)
    expect(dom.docListeners.get('click')?.size).toBe(1)

    // Re-running bootstrap is idempotent and does not duplicate listeners
    dom.evalScript(bootstrap)
    expect(dom.docListeners.get('click')?.size).toBe(1)

    // Live toggle off immediately removes class and listener
    const updated = dom.evalScript(buildUserscriptUpdateScript({
      ...DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS,
      imageLightbox: false,
    }))
    expect(updated).toBe(true)
    expect(dom.documentElement.classList.contains('rgu-image-lightbox-active')).toBe(false)
    expect(dom.docListeners.get('click')?.size ?? 0).toBe(0)

    // Live toggle back on re-activates
    dom.evalScript(buildUserscriptUpdateScript({
      ...DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS,
      imageLightbox: true,
    }))
    expect(dom.documentElement.classList.contains('rgu-image-lightbox-active')).toBe(true)
    expect(dom.docListeners.get('click')?.size).toBe(1)
  })

  it('tracks last read timeline anchor, inserts divider on revisit, respects auto-scroll, and cleans up on disable', () => {
    const dom = createDomSandbox('https://github.com/antfu/unocss/issues/99')
    const t1 = createMockElement('div', { 'class': 'js-timeline-item', 'data-gid': 'gid-1' })
    const t2 = createMockElement('div', { 'class': 'js-timeline-item', 'data-gid': 'gid-2' })
    dom.body.append(t1, t2)

    // First visit stores latest anchor without inserting a divider yet
    dom.evalScript(buildUserscriptBootstrapScript(DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS))
    const storedRaw = dom.localStorage.getItem('refined-github-last-read:/antfu/unocss/issues/99')
    expect(storedRaw).toBeTruthy()
    expect(JSON.parse(storedRaw!)[0].anchor).toBe('gid-2')
    expect(dom.body.querySelector('.refined-github-last-read-anchor')).toBeNull()

    // Revisit in a fresh document with a new timeline item shows divider after gid-2 and auto-scrolls
    const dom2 = createDomSandbox('https://github.com/antfu/unocss/issues/99')
    dom2.localStorage.setItem('refined-github-last-read:/antfu/unocss/issues/99', storedRaw!)
    const r1 = createMockElement('div', { 'class': 'js-timeline-item', 'data-gid': 'gid-1' })
    const r2 = createMockElement('div', { 'class': 'js-timeline-item', 'data-gid': 'gid-2' })
    const r3 = createMockElement('div', { 'class': 'js-timeline-item', 'data-gid': 'gid-3' })
    dom2.body.append(r1, r2, r3)

    dom2.evalScript(buildUserscriptBootstrapScript(DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS))
    const divider = dom2.body.querySelector('.refined-github-last-read-anchor')
    expect(divider).not.toBeNull()
    expect(divider?.scrolledIntoView).toBe(1)

    // Toggling lastRead off removes the divider immediately
    dom2.evalScript(buildUserscriptUpdateScript({
      ...DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS,
      lastRead: false,
    }))
    expect(dom2.body.querySelector('.refined-github-last-read-anchor')).toBeNull()

    // With lastReadAutoScroll disabled on revisit, divider renders without auto-scrolling
    const dom3 = createDomSandbox('https://github.com/antfu/unocss/issues/99')
    dom3.localStorage.setItem('refined-github-last-read:/antfu/unocss/issues/99', storedRaw!)
    dom3.body.append(
      createMockElement('div', { 'class': 'js-timeline-item', 'data-gid': 'gid-2' }),
      createMockElement('div', { 'class': 'js-timeline-item', 'data-gid': 'gid-3' }),
    )
    dom3.evalScript(buildUserscriptBootstrapScript({
      ...DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS,
      lastReadAutoScroll: false,
    }))
    const dividerNoScroll = dom3.body.querySelector('.refined-github-last-read-anchor')
    expect(dividerNoScroll).not.toBeNull()
    expect(dividerNoScroll?.scrolledIntoView).toBe(0)
  })

  it('enhances notification shelf with Quick Done FAB without closing the webview, and removes it on disable', async () => {
    const dom = createDomSandbox('https://github.com/antfu/unocss/pull/55')
    const shelf = createMockElement('div', { class: 'js-notification-shelf' })
    const doneBtn = createMockElement('button', { 'aria-label': 'Done', 'class': 'btn btn-sm' })
    shelf.append(doneBtn)
    dom.body.append(shelf)

    dom.evalScript(buildUserscriptBootstrapScript({
      ...DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS,
      notifications: true,
    }))
    const fab = dom.body.querySelector('[data-rgu-done-fab="true"]')
    expect(fab).not.toBeNull()

    fab!.click()
    expect(doneBtn.clicked).toBe(1)
    expect(dom.closeSpy).not.toHaveBeenCalled()

    // Toggling notificationsEnhanceShelf off removes the FAB cleanly
    dom.evalScript(buildUserscriptUpdateScript({
      ...DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS,
      notifications: true,
      notificationsEnhanceShelf: false,
    }))
    expect(dom.body.querySelector('[data-rgu-done-fab="true"]')).toBeNull()
  })

  it('reversibly hides issue numbers and auto-marks dependency bots done on /notifications', () => {
    const dom = createDomSandbox('https://github.com/notifications')
    const row = createMockElement('li', { class: 'notifications-list-item' })
    const link = createMockElement('a', { class: 'notification-list-item-link', href: 'https://github.com/antfu/unocss/pull/77' })
    const leftCol = createMockElement('div')
    const rightCol = createMockElement('div')
    const headerRow = createMockElement('div')
    const issueNo = createMockElement('span', { class: 'color-fg-muted' })
    issueNo.textContent = '#77'
    headerRow.append(issueNo)
    const title = createMockElement('p', { class: 'markdown-title' })
    title.textContent = 'chore(deps): update vitest to v5'
    rightCol.append(headerRow, title)
    link.append(leftCol, rightCol)

    const avatarStack = createMockElement('div', { class: 'AvatarStack' })
    const reasonEl = createMockElement('span')
    reasonEl.textContent = 'subscribed'
    const submitBtn = createMockElement('button', { type: 'submit' })
    submitBtn.append(createMockElement('svg', { class: 'octicon-check' }))

    row.append(link, avatarStack, reasonEl, submitBtn)
    dom.body.append(row)

    dom.evalScript(buildUserscriptBootstrapScript({
      ...DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS,
      notifications: true,
    }))
    expect(issueNo.getAttribute('data-rgu-hidden')).toBe('true')
    expect(submitBtn.clicked).toBe(1)

    // Toggling notificationsHideIssueNumber off restores #77 live
    dom.evalScript(buildUserscriptUpdateScript({
      ...DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS,
      notifications: true,
      notificationsAutoMarkDone: false,
      notificationsHideIssueNumber: false,
    }))
    expect(issueNo.getAttribute('data-rgu-hidden')).toBeNull()
  })
})

describe('refinedGitHubUserscriptController', () => {
  function createMockWebContents(initialUrl: string) {
    let url = initialUrl
    let destroyed = false
    let seq = 0
    const activeCssKeys = new Set<string>()
    let hasController = false

    const insertCSS = vi.fn(async (_css: string) => {
      const key = `css-${++seq}`
      activeCssKeys.add(key)
      return key
    })
    const removeInsertedCSS = vi.fn(async (key: string) => {
      activeCssKeys.delete(key)
    })
    const executeJavaScript = vi.fn(async (code: string) => {
      if (code.includes('createImageLightboxFeature')) {
        hasController = true
        return undefined
      }
      return hasController
    })

    const target: UserscriptWebContentsTarget = {
      isDestroyed: () => destroyed,
      getURL: () => url,
      insertCSS,
      removeInsertedCSS,
      executeJavaScript,
    }

    return {
      target,
      insertCSS,
      removeInsertedCSS,
      executeJavaScript,
      activeCssKeys,
      setUrl: (next: string) => { url = next },
      setDestroyed: (val: boolean) => { destroyed = val },
    }
  }

  it('injects CSS & bootstraps JS on github.com, updates live without re-bootstrapping, and skips auth pages', async () => {
    const controller = new RefinedGitHubUserscriptController(DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS)
    const wc = createMockWebContents('https://github.com/antfu/unocss/pull/1')

    await controller.apply(wc.target)
    expect(wc.insertCSS).toHaveBeenCalledTimes(1)
    expect(wc.activeCssKeys.size).toBe(1)
    // First apply checks update (returns false) then bootstraps
    expect(wc.executeJavaScript).toHaveBeenCalledTimes(2)

    // Live toggle removes previous CSS, inserts updated CSS, and runs lightweight update only
    const updatedSettings: RefinedGitHubUserscriptSettings = {
      ...DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS,
      notifications: false,
    }
    controller.setSettings(updatedSettings)
    await controller.apply(wc.target)
    expect(wc.removeInsertedCSS).toHaveBeenCalledTimes(1)
    expect(wc.insertCSS).toHaveBeenCalledTimes(2)
    expect(wc.activeCssKeys.size).toBe(1)
    expect(wc.executeJavaScript).toHaveBeenCalledTimes(3)

    // Navigating to GitHub auth page removes CSS and sends disable update
    wc.setUrl('https://github.com/login')
    await controller.apply(wc.target)
    expect(wc.activeCssKeys.size).toBe(0)
    expect(wc.insertCSS).toHaveBeenCalledTimes(2)
    expect(wc.executeJavaScript).toHaveBeenCalledTimes(4)

    // Navigating to external OAuth IdP does not inject CSS or execute JS
    wc.setUrl('https://accounts.google.com/signin')
    await controller.apply(wc.target)
    expect(wc.activeCssKeys.size).toBe(0)
    expect(wc.insertCSS).toHaveBeenCalledTimes(2)
    expect(wc.executeJavaScript).toHaveBeenCalledTimes(4)
  })

  it('does not insert CSS or bootstrap JS when all features are disabled on a fresh page', async () => {
    const allOff = setAllUserscriptFeatures(DEFAULT_REFINED_GITHUB_USERSCRIPT_SETTINGS, false)
    const controller = new RefinedGitHubUserscriptController(allOff)
    const wc = createMockWebContents('https://github.com/antfu/unocss/issues/5')

    await controller.apply(wc.target)
    expect(wc.insertCSS).not.toHaveBeenCalled()
    // Only the lightweight update check runs (returns false); bootstrap is skipped
    expect(wc.executeJavaScript).toHaveBeenCalledTimes(1)
  })
})
