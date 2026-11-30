import { describe, expect, it } from 'vitest'
import {
  createNativeOidcClient, isOidcAuthenticationError, type OidcAuthorizationTransaction,
  type OidcNativeClientConfig,
} from '@platform-modules/auth/oidc-client'

describe('independent native reporting client adoption', () => {
  it('uses the public export and a host-owned single-use store without a client secret', async () => {
    const pending = new Map<string, OidcAuthorizationTransaction>()
    const issuer = 'https://accounts.example.test'
    const redirectUri = 'http://127.0.0.1:49321/report-login'
    const metadata = {
      issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
      jwks_uri: issuer + '/jwks', response_types_supported: ['code'],
      subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['EdDSA'],
      token_endpoint_auth_methods_supported: ['none'], code_challenge_methods_supported: ['S256'],
    }
    let exchanges = 0
    const config: OidcNativeClientConfig = {
      issuer, clientId: 'native-reporting', redirectUri, resource: 'https://api.example.test/reports',
      scopes: ['report:read', 'offline_access'],
      transactions: {
        async put(value) { pending.set(value.state, value) },
        async consume(state) { const value = pending.get(state) ?? null; pending.delete(state); return value },
      },
      fetch: async input => {
        const url = new URL(input instanceof Request ? input.url : String(input))
        if (url.pathname === '/.well-known/openid-configuration') return Response.json(metadata)
        exchanges += 1
        throw new Error('Unexpected token exchange')
      },
    }
    const client = await createNativeOidcClient(config)
    const params = new URL((await client.startAuthorization({ context: 'report-window' })).authorizationUrl).searchParams
    expect(params.get('code_challenge_method')).toBe('S256')
    expect(params.get('redirect_uri')).toBe(redirectUri)
    expect(params.get('client_id')).toBe('native-reporting')
    expect(pending.size).toBe(1)
    expect(Object.keys(client).sort()).toEqual(['finishAuthorization', 'refresh', 'revoke', 'startAuthorization'])
    const error = await client.finishAuthorization(redirectUri + '?state=unknown&code=untrusted')
      .catch((value: unknown) => value)
    expect(isOidcAuthenticationError(error)).toBe(true)
    expect(exchanges).toBe(0)
  })
})
