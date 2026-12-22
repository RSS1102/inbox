import type { UploadRawData } from 'electron'
import type { WindowOpenInput } from './browser-navigation'
import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'
import {
  decideNavigation,
  decideWindowOpen,
  isAllowedPopupUrl,
  isGitHubAuthUrl,
  resolveAuthFlowAfterCommit,
  resolveAuthFlowOnRedirect,
  sanitizeBrowserUserAgent,
} from './browser-navigation'

function makeWindowOpenDetails(overrides: Partial<WindowOpenInput> = {}): WindowOpenInput {
  return {
    url: 'https://github.com/antfu/unocss/issues/1',
    disposition: 'foreground-tab',
    referrer: { url: '', policy: 'default' },
    postBody: undefined,
    ...overrides,
  }
}

describe('isGitHubAuthUrl', () => {
  it('detects GitHub SAML SSO and login endpoints', () => {
    expect(isGitHubAuthUrl('https://github.com/orgs/acme/sso?return_to=%2Facme%2Fapp')).toBe(true)
    expect(isGitHubAuthUrl('https://github.com/orgs/acme/saml/initiate')).toBe(true)
    expect(isGitHubAuthUrl('https://github.com/orgs/acme/saml/consume')).toBe(true)
    expect(isGitHubAuthUrl('https://github.com/enterprises/acme-corp/sso')).toBe(true)
    expect(isGitHubAuthUrl('https://github.com/enterprises/acme-corp/saml/initiate')).toBe(true)
    expect(isGitHubAuthUrl('https://github.com/enterprises/acme-corp/saml/consume')).toBe(true)
    expect(isGitHubAuthUrl('https://github.com/businesses/acme-corp/saml/consume')).toBe(true)
    expect(isGitHubAuthUrl('https://github.com/saml/initiate')).toBe(true)
    expect(isGitHubAuthUrl('https://github.com/login?return_to=%2Fnotifications')).toBe(true)
    expect(isGitHubAuthUrl('https://github.com/login/oauth/authorize?client_id=abc')).toBe(true)
    expect(isGitHubAuthUrl('https://github.com/session')).toBe(true)
    expect(isGitHubAuthUrl('https://github.com/sessions/two-factor/app')).toBe(true)
  })

  it('does not treat regular GitHub pages or external hosts as GitHub auth URLs', () => {
    expect(isGitHubAuthUrl('https://github.com/antfu/unocss/pull/123')).toBe(false)
    expect(isGitHubAuthUrl('https://github.com/orgs/vitejs/discussions/42')).toBe(false)
    expect(isGitHubAuthUrl('https://github.com/antfu/login')).toBe(false)
    expect(isGitHubAuthUrl('https://evil.example/orgs/acme/sso')).toBe(false)
    expect(isGitHubAuthUrl('not-a-url')).toBe(false)
  })
})

describe('sanitizeBrowserUserAgent', () => {
  it('removes Electron and app tokens while keeping Chrome/Safari tokens intact', () => {
    const devUa = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) antfu-inbox/0.1.0 Chrome/142.0.0.0 Electron/45.8.2 Safari/537.36'
    expect(sanitizeBrowserUserAgent(devUa)).toBe(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
    )

    const packagedUa = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Inbox/0.1.0 Chrome/142.0.0.0 Electron/45.8.2 Safari/537.36'
    expect(sanitizeBrowserUserAgent(packagedUa)).toBe(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
    )

    const spacedUa = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) GitHub Inbox/0.1.0 Chrome/142.0.0.0 Electron/45.8.2 Safari/537.36'
    expect(sanitizeBrowserUserAgent(spacedUa)).toBe(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
    )
  })

  it('is idempotent on an already sanitized Chrome User-Agent', () => {
    const cleanUa = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36'
    expect(sanitizeBrowserUserAgent(cleanUa)).toBe(cleanUa)
  })
})

describe('decideNavigation and SAML SSO lifecycle', () => {
  it('opens external links in system browser during normal GitHub browsing', () => {
    expect(decideNavigation(
      'https://vite.dev/guide/',
      'https://github.com/vitejs/vite/pull/42',
      false,
    )).toEqual({
      decision: 'open-external',
      nextAuthFlowActive: false,
    })
  })

  it('ignores non-HTTP schemes without redirecting externally', () => {
    expect(decideNavigation(
      'mailto:team@example.com',
      'https://github.com/vitejs/vite/pull/42',
      false,
    )).toEqual({
      decision: 'ignore',
      nextAuthFlowActive: false,
    })
  })

  it('keeps an entire multi-hop Enterprise SAML SSO round-trip inside the embedded pane', () => {
    // 1. User clicks SSO button from an org PR
    const step1 = decideNavigation(
      'https://github.com/enterprises/acme/sso?return_to=%2Facme%2Frepo%2Fpull%2F7',
      'https://github.com/acme/repo/pull/7',
      false,
    )
    expect(step1).toEqual({ decision: 'allow', nextAuthFlowActive: true })

    // 2. User clicks Continue -> POST to /saml/initiate
    const step2 = decideNavigation(
      'https://github.com/enterprises/acme/saml/initiate',
      'https://github.com/enterprises/acme/sso',
      step1.nextAuthFlowActive,
    )
    expect(step2).toEqual({ decision: 'allow', nextAuthFlowActive: true })

    // 3. GitHub redirects (302) or POSTs to corporate IdP (Okta/Entra/Google)
    const afterRedirect = resolveAuthFlowOnRedirect(
      'https://login.microsoftonline.com/tenant/saml2?SAMLRequest=xyz&RelayState=abc',
      'https://github.com/enterprises/acme/saml/initiate',
      step2.nextAuthFlowActive,
    )
    expect(afterRedirect).toBe(true)

    const idpPost = decideNavigation(
      'https://login.microsoftonline.com/tenant/login',
      'https://login.microsoftonline.com/tenant/saml2?SAMLRequest=xyz',
      afterRedirect,
    )
    expect(idpPost).toEqual({ decision: 'allow', nextAuthFlowActive: true })

    // 4. IdP hops across MFA provider (e.g. Duo) and back
    const mfaStep = decideNavigation(
      'https://api-1234.duosecurity.com/frame/v4/auth/prompt',
      'https://login.microsoftonline.com/tenant/login',
      idpPost.nextAuthFlowActive,
    )
    expect(mfaStep).toEqual({ decision: 'allow', nextAuthFlowActive: true })

    // 5. IdP auto-POSTs SAMLResponse + RelayState back to GitHub /saml/consume
    const consumeStep = decideNavigation(
      'https://github.com/enterprises/acme/saml/consume',
      'https://login.microsoftonline.com/tenant/kmsi',
      mfaStep.nextAuthFlowActive,
    )
    expect(consumeStep).toEqual({ decision: 'allow', nextAuthFlowActive: true })
    expect(resolveAuthFlowAfterCommit('https://github.com/enterprises/acme/saml/consume')).toBe(true)

    // 6. GitHub finishes SAML consume and lands back on the PR -> exits auth flow
    const afterDone = resolveAuthFlowAfterCommit('https://github.com/acme/repo/pull/7')
    expect(afterDone).toBe(false)

    // 7. Subsequent external links open in system browser again
    expect(decideNavigation(
      'https://docs.example.com/',
      'https://github.com/acme/repo/pull/7',
      afterDone,
    )).toEqual({
      decision: 'open-external',
      nextAuthFlowActive: false,
    })
  })

  it('allows HTTP-POST SAML binding directly from a GitHub SSO page to an external IdP', () => {
    expect(decideNavigation(
      'https://sso.corp.example/idp/SSO.saml2',
      'https://github.com/orgs/acme/saml/initiate',
      false,
    )).toEqual({
      decision: 'allow',
      nextAuthFlowActive: true,
    })
  })

  it('allows external navigation containing SAMLRequest query parameter', () => {
    expect(decideNavigation(
      'https://idp.example.com/sso?SAMLRequest=encoded&RelayState=state',
      'https://github.com/acme/repo',
      false,
    )).toEqual({
      decision: 'allow',
      nextAuthFlowActive: true,
    })
  })

  it('activates auth flow when GitHub 302-redirects directly from a repo page to SSO or an IdP', () => {
    expect(resolveAuthFlowOnRedirect(
      'https://github.com/orgs/acme/sso?return_to=%2Facme%2Frepo',
      'https://github.com/acme/repo/pull/1',
      false,
    )).toBe(true)

    expect(resolveAuthFlowOnRedirect(
      'https://acme.okta.com/app/github/sso/saml?SAMLRequest=abc',
      'https://github.com/acme/repo/pull/1',
      false,
    )).toBe(true)

    expect(resolveAuthFlowOnRedirect(
      'https://github.com/acme/new-repo/pull/1',
      'https://github.com/acme/old-repo/pull/1',
      false,
    )).toBe(false)
  })
})

describe('decideWindowOpen', () => {
  it('opens external target=_blank links in system browser during normal browsing', () => {
    expect(decideWindowOpen(
      makeWindowOpenDetails({ url: 'https://forges.link/' }),
      'https://github.com/antfu/unocss/issues/1',
      false,
    )).toEqual({
      decision: { action: 'open-external', url: 'https://forges.link/' },
      nextAuthFlowActive: false,
    })
  })

  it('loads GitHub target=_blank links in pane and enters auth flow for SSO links', () => {
    expect(decideWindowOpen(
      makeWindowOpenDetails({ url: 'https://github.com/orgs/acme/sso' }),
      'https://github.com/acme/repo/pull/1',
      false,
    )).toEqual({
      decision: {
        action: 'load-in-pane',
        url: 'https://github.com/orgs/acme/sso',
        options: undefined,
      },
      nextAuthFlowActive: true,
    })
  })

  it('preserves POST body, content type, and referrer when a target=_blank form submits to GitHub SAML consume', () => {
    const rawData: UploadRawData = {
      type: 'rawData',
      bytes: Buffer.from('SAMLResponse=abc&RelayState=xyz'),
    }
    const result = decideWindowOpen(
      makeWindowOpenDetails({
        url: 'https://github.com/enterprises/acme/saml/consume',
        referrer: { url: 'https://acme.okta.com/', policy: 'strict-origin-when-cross-origin' },
        postBody: {
          contentType: 'application/x-www-form-urlencoded',
          data: [rawData],
        },
      }),
      'https://acme.okta.com/app/github/sso/saml',
      true,
    )

    expect(result).toEqual({
      decision: {
        action: 'load-in-pane',
        url: 'https://github.com/enterprises/acme/saml/consume',
        options: {
          httpReferrer: { url: 'https://acme.okta.com/', policy: 'strict-origin-when-cross-origin' },
          postData: [rawData],
          extraHeaders: 'Content-Type: application/x-www-form-urlencoded',
        },
      },
      nextAuthFlowActive: true,
    })
  })

  it('includes multipart boundary in Content-Type when postBody specifies one', () => {
    const rawData: UploadRawData = {
      type: 'rawData',
      bytes: Buffer.from('body'),
    }
    const result = decideWindowOpen(
      makeWindowOpenDetails({
        url: 'https://github.com/orgs/acme/saml/consume',
        postBody: {
          contentType: 'multipart/form-data',
          boundary: '----Boundary123',
          data: [rawData],
        },
      }),
      'https://idp.example.com/',
      true,
    )

    expect(result.decision).toEqual({
      action: 'load-in-pane',
      url: 'https://github.com/orgs/acme/saml/consume',
      options: {
        postData: [rawData],
        extraHeaders: 'Content-Type: multipart/form-data; boundary=----Boundary123',
      },
    })
  })

  it('allows in-app auth popups for IdP windows and about:blank during an active SSO flow', () => {
    expect(decideWindowOpen(
      makeWindowOpenDetails({
        url: 'https://accounts.google.com/o/oauth2/v2/auth',
        disposition: 'new-window',
      }),
      'https://acme.okta.com/login',
      true,
    )).toEqual({
      decision: { action: 'allow-popup' },
      nextAuthFlowActive: true,
    })

    expect(decideWindowOpen(
      makeWindowOpenDetails({
        url: 'about:blank',
        disposition: 'new-window',
      }),
      'https://github.com/enterprises/acme/sso',
      true,
    )).toEqual({
      decision: { action: 'allow-popup' },
      nextAuthFlowActive: true,
    })
  })

  it('denies dangerous schemes even during an active SSO flow', () => {
    expect(decideWindowOpen(
      makeWindowOpenDetails({ url: 'file:///etc/passwd', disposition: 'new-window' }),
      'https://acme.okta.com/login',
      true,
    )).toEqual({
      decision: { action: 'deny' },
      nextAuthFlowActive: true,
    })

    expect(isAllowedPopupUrl('https://idp.example.com')).toBe(true)
    expect(isAllowedPopupUrl('about:blank')).toBe(true)
    expect(isAllowedPopupUrl('javascript:alert(1)')).toBe(false)
    expect(isAllowedPopupUrl('file:///etc/passwd')).toBe(false)
  })
})
