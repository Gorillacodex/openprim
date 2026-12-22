import { describe, expect, it } from 'vitest'
import {
  createOidcClient, isOidcAuthenticationError, type OidcAuthorizationTransaction,
  type OidcTransactionStore,
} from '@openprim/auth/oidc-client'

describe('independent reporting service OIDC adoption', () => {
  it('uses a host state store and refuses a callback without a matching transaction', async () => {
    const pending = new Map<string, OidcAuthorizationTransaction>()
    const transactions: OidcTransactionStore = {
      async put(value) { pending.set(value.state, value) },
      async consume(state) { const value = pending.get(state) ?? null; pending.delete(state); return value },
    }
    const issuer = 'https://accounts.example.test'
    const metadata = {
      issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token',
      jwks_uri: issuer + '/jwks', response_types_supported: ['code'],
      subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['EdDSA'],
      token_endpoint_auth_methods_supported: ['client_secret_basic'], code_challenge_methods_supported: ['S256'],
    }
    let exchanges = 0
    const client = await createOidcClient({
      issuer, clientId: 'reporting', clientSecret: 'isolated-consumer-fixture-secret',
      redirectUri: 'https://reports.example.test/callback', resource: 'https://api.example.test/reports',
      scopes: ['report:read'], transactions,
      fetch: async input => {
        const url = new URL(input instanceof Request ? input.url : String(input))
        if (url.pathname === '/.well-known/openid-configuration') return Response.json(metadata)
        exchanges += 1
        throw new Error('Unexpected token exchange')
      },
    })
    const { authorizationUrl, browserBinding } = await client.startAuthorization({ context: '/reports', prompt: 'create' })
    const params = new URL(authorizationUrl).searchParams
    expect(params.get('code_challenge_method')).toBe('S256')
    expect(params.get('prompt')).toBe('create')
    expect(pending.size).toBe(1)
    const error = await client.finishAuthorization('https://reports.example.test/callback?state=unknown&code=untrusted', browserBinding)
      .catch((value: unknown) => value)
    expect(isOidcAuthenticationError(error)).toBe(true)
    expect(exchanges).toBe(0)
  })
})
