import { describe, expect, it } from 'vitest'
import { browserBindingCookie, createOidcClient, isOidcAuthenticationError, isOidcUnavailableError, type OidcClient, type OidcAuthorizationTransaction, type OidcTransactionStore } from './oidc-client.js'

const issuer = 'https://identity.example/oidc'
const redirectUri = 'https://product.example/auth/callback'
const resource = 'https://identity.example/product-access'
const clientId = 'product-web'
const b64 = (value: Uint8Array) => btoa(String.fromCharCode(...value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const encode = (value: unknown) => b64(new TextEncoder().encode(JSON.stringify(value)))

async function setup(fault?: 'nonce' | 'audience' | 'issuer' | 'signature' | 'algorithm' | 'userinfo_subject') {
  const keys = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])
  const jwk = { ...await crypto.subtle.exportKey('jwk', keys.publicKey), kid: 'test-key', alg: 'EdDSA', use: 'sig' }
  const pending = new Map<string, OidcAuthorizationTransaction>()
  let now = Math.floor(Date.now() / 1000)
  let tokenCalls = 0
  let transportFailure: 'network' | 'invalid_grant' | 'server_error' | undefined
  let current: OidcAuthorizationTransaction | undefined
  const store: OidcTransactionStore = {
    async put(transaction) { pending.set(transaction.state, transaction); current = transaction },
    async consume(state) { const value = pending.get(state) ?? null; pending.delete(state); return value },
  }
  const transport: typeof fetch = async (input, init) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    const json = (data: unknown) => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } })
    if (url.href === issuer + '/.well-known/openid-configuration') return json({
      issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
      jwks_uri: issuer + '/jwks', userinfo_endpoint: issuer + '/userinfo', introspection_endpoint: issuer + '/introspect',
      revocation_endpoint: issuer + '/revoke', response_types_supported: ['code'],
      id_token_signing_alg_values_supported: ['EdDSA'], subject_types_supported: ['public'],
      code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['client_secret_basic'],
    })
    if (transportFailure === 'network') throw new TypeError('private-token-material network failure')
    if (transportFailure) return new Response(JSON.stringify({ error: transportFailure, error_description: 'private-token-material' }), {
      status: transportFailure === 'server_error' ? 503 : 400, headers: { 'content-type': 'application/json' },
    })
    if (url.href === issuer + '/jwks') return json({ keys: [jwk] })
    if (url.href === issuer + '/userinfo') {
      expect(request.headers.get('authorization')).toBe('Bearer server-only-access')
      return json({ sub: fault === 'userinfo_subject' ? 'another-subject' : 'stable-subject', email: 'member@example.test', email_verified: true })
    }
    if (url.href === issuer + '/token') {
      tokenCalls += 1
      const body = new URLSearchParams(await request.text())
      expect(request.headers.get('authorization')).toMatch(/^Basic /)
      expect(body.get('resource')).toBe(resource)
      if (body.get('grant_type') === 'client_credentials') {
        expect(body.get('scope')).toBe('product:access')
        return json({ access_token: 'service-access', token_type: 'Bearer', expires_in: 300 })
      }
      expect(body.get('redirect_uri')).toBe(redirectUri)
      expect(body.get('code_verifier')).toBe(current!.codeVerifier)
      const header = encode({ alg: fault === 'algorithm' ? 'none' : 'EdDSA', kid: 'test-key' })
      const payload = encode({
        iss: fault === 'issuer' ? 'https://other.example' : issuer,
        sub: 'stable-subject',
        aud: fault === 'audience' ? 'other-client' : clientId,
        iat: now, exp: now + 300,
        nonce: fault === 'nonce' ? 'wrong-nonce' : current!.nonce,
        email: 'member@example.test', email_verified: true,
      })
      const inputBytes = new TextEncoder().encode(header + '.' + payload)
      const signature = new Uint8Array(await crypto.subtle.sign('Ed25519', keys.privateKey, inputBytes))
      if (fault === 'signature') signature[0] = signature[0]! ^ 1
      return json({
        access_token: 'server-only-access', refresh_token: 'server-only-refresh',
        token_type: 'Bearer', expires_in: 300,
        id_token: header + '.' + payload + '.' + b64(signature),
      })
    }
    throw new Error('Unexpected isolated issuer request: ' + url.pathname)
  }
  const client = await createOidcClient({
    issuer, clientId, clientSecret: 'test-client-secret', redirectUri, resource,
    scopes: ['openid', 'email', 'product:access'], transactions: store, fetch: transport,
    now: () => now,
  })
  // The browser that started each login, by its state.
  const bindings = new Map<string, string>()
  return {
    finish: (callback: URL) => client.finishAuthorization(callback, bindings.get(callback.searchParams.get('state') ?? '')),
    client, pending, tokenCalls: () => tokenCalls,
    failTransport: (failure: typeof transportFailure) => { transportFailure = failure },
    advance: (seconds: number) => { now += seconds },
    callback: async () => {
      const result = await client.startAuthorization({ context: '/projects', prompt: 'create' })
      const authorization = new URL(result.authorizationUrl)
      bindings.set(authorization.searchParams.get('state')!, result.browserBinding)
      expect(authorization.searchParams.get('code_challenge_method')).toBe('S256')
      expect(authorization.searchParams.get('code_challenge')).toMatch(/^[a-zA-Z0-9_-]{43}$/)
      expect(authorization.searchParams.get('prompt')).toBe('create')
      return new URL(redirectUri + '?code=valid-code&state=' + authorization.searchParams.get('state') + '&iss=' + encodeURIComponent(issuer))
    },
  }
}

describe('secaudit: maintained OIDC relying party', () => {
  it('verifies a signed ID token, PKCE and single-use state; keeps token material server-side', async () => {
    const fixture = await setup()
    const callback = await fixture.callback()
    const result = await fixture.finish(callback)
    expect(result.identity).toEqual({ issuer, subject: 'stable-subject', email: 'member@example.test', emailVerified: true })
    expect(result.context).toBe('/projects')
    expect(result.tokens.accessToken).toBe('server-only-access')
    expect(result.tokens.tokenType).toBe('Bearer')
    await expect(fixture.finish(callback)).rejects.toMatchObject({ code: 'oidc_authentication_failed' })
    expect(fixture.tokenCalls()).toBe(1)
  })

  it.each(['nonce', 'audience', 'issuer', 'signature', 'algorithm', 'userinfo_subject'] as const)('rejects wrong %s without establishing identity', async fault => {
    const fixture = await setup(fault)
    const callback = await fixture.callback()
    await expect(fixture.finish(callback)).rejects.toMatchObject({ code: 'oidc_authentication_failed', operation: 'authorization' })
  })

  it('rejects a login that another browser started, without using it up', async () => {
    const fixture = await setup()
    // Started first, because the test issuer knows only the latest login.
    const other = (await fixture.client.startAuthorization()).browserBinding
    const callback = await fixture.callback()
    for (const binding of [undefined, '', other, callback.searchParams.get('state')!]) {
      await expect(fixture.client.finishAuthorization(callback, binding)).rejects.toMatchObject({ code: 'oidc_authentication_failed' })
    }
    expect(fixture.tokenCalls()).toBe(0)
    expect((await fixture.finish(callback)).identity.subject).toBe('stable-subject')
  })

  it('names the cookie after the login, the same at the start and in the callback', async () => {
    const { client } = await setup()
    const [one, two] = [await client.startAuthorization(), await client.startAuthorization()]
    const callback = redirectUri + '?code=x&state=' + new URL(one.authorizationUrl).searchParams.get('state')
    expect(browserBindingCookie(callback)).toBe(browserBindingCookie(one.authorizationUrl))
    expect(browserBindingCookie(one.authorizationUrl)).toMatch(/^__Host-oidc-[A-Za-z0-9_-]{16}$/)
    expect(browserBindingCookie(two.authorizationUrl)).not.toBe(browserBindingCookie(one.authorizationUrl))
    expect(browserBindingCookie(redirectUri + '?state=%0d%0aSet-Cookie:x')).toBe('__Host-oidc-Set-Cookiex')
  })

  it('rejects expired state before sending the code or verifier', async () => {
    const fixture = await setup()
    const callback = await fixture.callback()
    fixture.advance(301)
    await expect(fixture.finish(callback)).rejects.toMatchObject({ code: 'oidc_authentication_failed' })
    expect(fixture.tokenCalls()).toBe(0)
  })

  it('rejects a callback on another origin and does not consume the legitimate transaction', async () => {
    const fixture = await setup()
    const callback = await fixture.callback()
    const foreign = new URL(callback)
    foreign.hostname = 'attacker.example'
    await expect(fixture.finish(foreign)).rejects.toMatchObject({ code: 'oidc_authentication_failed' })
    expect(fixture.pending.size).toBe(1)
    expect(fixture.tokenCalls()).toBe(0)
  })

  it('rejects a transaction from a different managed client', async () => {
    const fixture = await setup()
    const callback = await fixture.callback()
    const state = callback.searchParams.get('state')!
    fixture.pending.set(state, { ...fixture.pending.get(state)!, clientId: 'other-client' })
    await expect(fixture.finish(callback)).rejects.toMatchObject({ code: 'oidc_authentication_failed' })
    expect(fixture.tokenCalls()).toBe(0)
  })

  it('uses the maintained client-credentials grant without identity or offline scopes', async () => {
    const fixture = await setup()
    expect(await fixture.client.clientCredentials()).toMatchObject({ accessToken: 'service-access', tokenType: 'Bearer' })
  })
  it.each([
    ['nonce', undefined], ['nonce', ''], ['nonce', 'bad nonce'], ['codeVerifier', undefined],
    ['codeVerifier', 'short'], ['codeVerifier', 'x'.repeat(129)], ['context', { untrusted: true }],
    ['context', 'x'.repeat(1025)],
  ] satisfies Array<[string, unknown]>)('rejects malformed saved %s before token I/O', async (field, value) => {
    const fixture = await setup()
    const callback = await fixture.callback()
    const transaction = fixture.pending.get(callback.searchParams.get('state')!)!
    Reflect.set(transaction, field, value)
    await expect(fixture.finish(callback)).rejects.toMatchObject({
      code: 'oidc_authentication_failed', operation: 'authorization',
    })
    expect(fixture.tokenCalls()).toBe(0)
  })

  const operations: Array<{ operation: 'refresh' | 'service' | 'introspection' | 'revocation'; run(client: OidcClient): Promise<unknown> }> = [
    { operation: 'refresh', run: client => client.refresh('private-token-material') },
    { operation: 'service', run: client => client.clientCredentials() },
    { operation: 'introspection', run: client => client.introspect('private-token-material') },
    { operation: 'revocation', run: client => client.revoke('private-token-material', 'refresh_token') },
  ]
  it.each(operations)('normalizes $operation transport errors without secrets or raw causes', async operation => {
    const fixture = await setup()
    fixture.failTransport('network')
    const failure = await operation.run(fixture.client).catch(error => error)
    expect(isOidcUnavailableError(failure)).toBe(true)
    expect(failure).toMatchObject({ code: 'oidc_unavailable', operation: operation.operation })
    expect(String(failure) + JSON.stringify(failure)).not.toContain('private-token-material')
    expect(failure).not.toHaveProperty('cause')
  })

  it('distinguishes a rejected refresh grant from temporary provider failure', async () => {
    const fixture = await setup()
    fixture.failTransport('invalid_grant')
    const rejected = await fixture.client.refresh('private-token-material').catch(error => error)
    expect(isOidcAuthenticationError(rejected)).toBe(true)
    expect(rejected).toMatchObject({ code: 'oidc_authentication_failed', operation: 'refresh' })
    expect(String(rejected) + JSON.stringify(rejected)).not.toContain('private-token-material')
    fixture.failTransport('server_error')
    await expect(fixture.client.refresh('private-token-material')).rejects.toMatchObject({ code: 'oidc_unavailable', operation: 'refresh' })
  })

})
