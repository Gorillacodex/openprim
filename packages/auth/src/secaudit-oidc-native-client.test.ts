import { describe, expect, it } from 'vitest'
import { createNativeOidcClient, createOidcClient, type OidcAuthorizationTransaction, type OidcNativeClientConfig } from './oidc-client.js'

const issuer = 'https://identity.example/oidc'
const resource = 'https://identity.example/native-access'
const clientId = 'native-product'
const b64 = (value: Uint8Array) => btoa(String.fromCharCode(...value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const encode = (value: unknown) => b64(new TextEncoder().encode(JSON.stringify(value)))
type Fault = 'nonce' | 'audience' | 'issuer' | 'signature' | 'algorithm' | 'userinfo_subject' | 'missing_id_token'

async function setup(redirectUri = 'http://127.0.0.1:49152/auth/callback', fault?: Fault) {
  const keys = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])
  const jwk = { ...await crypto.subtle.exportKey('jwk', keys.publicKey), kid: 'native-test-key', alg: 'EdDSA', use: 'sig' }
  const pending = new Map<string, OidcAuthorizationTransaction>()
  let current: OidcAuthorizationTransaction | undefined
  let now = Math.floor(Date.now() / 1000)
  let tokenCalls = 0
  let failure: 'network' | 'invalid_grant' | undefined
  const revocations: string[] = []
  const transport: typeof fetch = async (input, init) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    expect(url.protocol).toBe('https:')
    expect(url.origin).toBe(new URL(issuer).origin)
    const json = (data: unknown) => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } })
    if (url.href === issuer + '/.well-known/openid-configuration') return json({
      issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
      jwks_uri: issuer + '/jwks', userinfo_endpoint: issuer + '/userinfo', revocation_endpoint: issuer + '/revoke',
      response_types_supported: ['code'], id_token_signing_alg_values_supported: ['EdDSA'], subject_types_supported: ['public'],
      code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'],
    })
    if (failure === 'network') throw new TypeError('private-native-token network failure')
    if (failure === 'invalid_grant') return new Response(JSON.stringify({ error: failure, error_description: 'private-native-token' }), {
      status: 400, headers: { 'content-type': 'application/json' },
    })
    if (url.href === issuer + '/jwks') return json({ keys: [jwk] })
    if (url.href === issuer + '/userinfo') {
      expect(request.headers.get('authorization')).toBe('Bearer native-access')
      return json({ sub: fault === 'userinfo_subject' ? 'other' : 'native-subject', email: 'native@example.test', email_verified: true })
    }
    const body = new URLSearchParams(await request.text())
    expect(request.headers.has('authorization')).toBe(false)
    expect(body.get('client_id')).toBe(clientId)
    expect(body.has('client_secret')).toBe(false)
    if (url.href === issuer + '/revoke') {
      expect(body.get('token_type_hint')).toBe('refresh_token')
      revocations.push(body.get('token')!)
      return new Response(null, { status: 200 })
    }
    if (url.href === issuer + '/token') {
      tokenCalls += 1
      expect(body.get('resource')).toBe(resource)
      if (body.get('grant_type') === 'refresh_token') {
        expect(body.get('refresh_token')).toBe('native-refresh')
        return json({ access_token: 'native-access-rotated', refresh_token: 'native-refresh-rotated', token_type: 'Bearer', expires_in: 300 })
      }
      expect(body.get('grant_type')).toBe('authorization_code')
      expect(body.get('redirect_uri')).toBe(redirectUri)
      expect(body.get('code_verifier')).toBe(current!.codeVerifier)
      const header = encode({ alg: fault === 'algorithm' ? 'none' : 'EdDSA', kid: 'native-test-key' })
      const payload = encode({
        iss: fault === 'issuer' ? 'https://other.example' : issuer,
        sub: 'native-subject', aud: fault === 'audience' ? 'other-client' : clientId,
        iat: now, exp: now + 300, nonce: fault === 'nonce' ? 'wrong-nonce' : current!.nonce,
      })
      const signature = new Uint8Array(await crypto.subtle.sign('Ed25519', keys.privateKey, new TextEncoder().encode(header + '.' + payload)))
      if (fault === 'signature') signature[0] = signature[0]! ^ 1
      return json({
        access_token: 'native-access', refresh_token: 'native-refresh', token_type: 'Bearer', expires_in: 300,
        ...(fault === 'missing_id_token' ? {} : { id_token: header + '.' + payload + '.' + b64(signature) }),
      })
    }
    throw new Error('Unexpected isolated issuer request')
  }
  const config: OidcNativeClientConfig = {
    issuer, clientId, redirectUri, resource, scopes: ['openid', 'email', 'offline_access', 'native:access'],
    transactions: {
      async put(value) { pending.set(value.state, value); current = value },
      async consume(state) { const value = pending.get(state) ?? null; pending.delete(state); return value },
    },
    fetch: transport, now: () => now,
  }
  const client = await createNativeOidcClient(config)
  return {
    client, config, pending, revocations, tokenCalls: () => tokenCalls,
    advance: (seconds: number) => { now += seconds },
    fail: (value: typeof failure) => { failure = value },
    callback: async () => {
      const authorization = new URL((await client.startAuthorization({ context: 'native-window', prompt: 'select_account' })).authorizationUrl)
      expect(authorization.searchParams.get('redirect_uri')).toBe(redirectUri)
      expect(authorization.searchParams.get('client_id')).toBe(clientId)
      expect(authorization.searchParams.get('code_challenge_method')).toBe('S256')
      expect(authorization.searchParams.get('code_challenge')).toMatch(/^[a-zA-Z0-9_-]{43}$/)
      expect(authorization.searchParams.get('prompt')).toBe('select_account')
      return new URL(redirectUri + '?code=native-code&state=' + authorization.searchParams.get('state') + '&iss=' + encodeURIComponent(issuer))
    },
  }
}

describe('secaudit: native public-client OIDC', () => {
  it.each(['http://127.0.0.1:49152/auth/callback', 'http://[::1]:49153/auth/callback'])('verifies native PKCE and signed identity at %s without a client secret', async redirect => {
    const fixture = await setup(redirect)
    const callback = await fixture.callback()
    const result = await fixture.client.finishAuthorization(callback)
    expect(result.identity).toEqual({ issuer, subject: 'native-subject', email: 'native@example.test', emailVerified: true })
    expect(result.context).toBe('native-window')
    expect(result.tokens.refreshToken).toBe('native-refresh')
    expect(Object.keys(fixture.client).sort()).toEqual(['finishAuthorization', 'refresh', 'revoke', 'startAuthorization'])
    await expect(fixture.client.finishAuthorization(callback)).rejects.toMatchObject({ code: 'oidc_authentication_failed' })
    expect(fixture.tokenCalls()).toBe(1)
    expect(await fixture.client.refresh('native-refresh')).toMatchObject({ accessToken: 'native-access-rotated', refreshToken: 'native-refresh-rotated' })
    await fixture.client.revoke('native-refresh-rotated', 'refresh_token')
    expect(fixture.revocations).toEqual(['native-refresh-rotated'])
  })

  it.each(['nonce', 'audience', 'issuer', 'signature', 'algorithm', 'userinfo_subject', 'missing_id_token'] as const)('rejects %s with the maintained verifier', async fault => {
    const fixture = await setup(undefined, fault)
    await expect(fixture.client.finishAuthorization(await fixture.callback())).rejects.toMatchObject({ code: 'oidc_authentication_failed' })
  })

  it.each([
    'http://localhost:49152/auth/callback', 'http://0.0.0.0:49152/auth/callback', 'http://192.168.1.1:49152/auth/callback',
    'http://2130706433:49152/auth/callback', 'http://0x7f000001:49152/auth/callback', 'http://127.1:49152/auth/callback',
    'http://127.0.0.1/auth/callback', 'http://127.0.0.1:0/auth/callback', 'http://127.0.0.1:80/auth/callback', 'http://127.0.0.1:65536/auth/callback',
    'http://127.0.0.1:49152/', 'http://127.0.0.1:49152/auth/callback?state=x', 'http://127.0.0.1:49152/auth/callback#fragment',
    'http://user@127.0.0.1:49152/auth/callback', 'https://127.0.0.1:49152/auth/callback', 'customapp://callback',
  ])('rejects unsafe or ambiguous configured callback %s before discovery', async redirectUri => {
    const fixture = await setup()
    let calls = 0
    await expect(createNativeOidcClient({ ...fixture.config, redirectUri, fetch: async () => { calls++; throw new Error('must not run') } })).rejects.toMatchObject({ code: 'oidc_unavailable' })
    expect(calls).toBe(0)
  })

  it.each(['http://127.0.0.1:49154/auth/callback', 'http://[::1]:49152/auth/callback', 'http://127.0.0.1:49152/other'])('rejects another callback binding %s without consuming state', async destination => {
    const fixture = await setup()
    const callback = await fixture.callback()
    await expect(fixture.client.finishAuthorization(destination + callback.search)).rejects.toMatchObject({ code: 'oidc_authentication_failed' })
    expect(fixture.pending.size).toBe(1)
    expect(fixture.tokenCalls()).toBe(0)
    await fixture.client.finishAuthorization(callback)
  })

  it('rejects expired and malformed transactions before token I/O', async () => {
    const fixture = await setup()
    const callback = await fixture.callback()
    fixture.advance(301)
    await expect(fixture.client.finishAuthorization(callback)).rejects.toMatchObject({ code: 'oidc_authentication_failed' })
    const next = await fixture.callback()
    const value = fixture.pending.get(next.searchParams.get('state')!)!
    value.codeVerifier = 'short'
    await expect(fixture.client.finishAuthorization(next)).rejects.toMatchObject({ code: 'oidc_authentication_failed' })
    expect(fixture.tokenCalls()).toBe(0)
  })

  it('rejects native secrets and keeps confidential callbacks HTTPS-only', async () => {
    const fixture = await setup()
    const bad = { ...fixture.config }
    Reflect.set(bad, 'clientSecret', 'must-not-be-embedded')
    await expect(createNativeOidcClient(bad)).rejects.toMatchObject({ code: 'oidc_unavailable' })
    await expect(createOidcClient({ ...fixture.config, clientSecret: 'server-only' })).rejects.toMatchObject({ code: 'oidc_unavailable' })
  })

  it.each([
    ['code_challenge_methods_supported', ['plain']],
    ['token_endpoint', 'http://identity.example/oidc/token'],
    ['authorization_endpoint', 'https://other.example/authorize'],
  ] satisfies Array<[string, unknown]>)('rejects unsafe discovery %s without token I/O', async (field, value) => {
    const fixture = await setup()
    const transport: typeof fetch = async (input, init) => {
      const response = await fixture.config.fetch!(input, init)
      if (String(input).endsWith('/.well-known/openid-configuration')) {
        const metadata = await response.json() as Record<string, unknown>
        metadata[field] = value
        return new Response(JSON.stringify(metadata), { headers: { 'content-type': 'application/json' } })
      }
      return response
    }
    await expect(createNativeOidcClient({ ...fixture.config, fetch: transport })).rejects.toMatchObject({ code: 'oidc_unavailable' })
    expect(fixture.tokenCalls()).toBe(0)
  })

  it('rejects duplicate state without consuming the legitimate native transaction', async () => {
    const fixture = await setup()
    const callback = await fixture.callback()
    const duplicate = new URL(callback)
    duplicate.searchParams.append('state', duplicate.searchParams.get('state')!)
    await expect(fixture.client.finishAuthorization(duplicate)).rejects.toMatchObject({ code: 'oidc_authentication_failed' })
    expect(fixture.pending.size).toBe(1)
    expect(fixture.tokenCalls()).toBe(0)
  })

  it('keeps typed temporary failures and rejected refreshes free of private tokens', async () => {
    const fixture = await setup()
    fixture.fail('network')
    for (const action of [() => fixture.client.refresh('private-native-token'), () => fixture.client.revoke('private-native-token', 'refresh_token')]) {
      const failure = await action().catch(error => error)
      expect(failure).toMatchObject({ code: 'oidc_unavailable' })
      expect(String(failure) + JSON.stringify(failure)).not.toContain('private-native-token')
      expect(failure).not.toHaveProperty('cause')
    }
    fixture.fail('invalid_grant')
    await expect(fixture.client.refresh('private-native-token')).rejects.toMatchObject({ code: 'oidc_authentication_failed', operation: 'refresh' })
  })
})
