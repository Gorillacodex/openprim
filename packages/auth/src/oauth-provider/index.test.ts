import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import {
  authorize, exchangeToken, getClient, InvalidOAuthRedirectUrisError, OAuthRedirectUriMismatchError, registerClient,
} from './index.js'
import { deriveCodeChallengeS256 } from './pkce.js'
import { oauthClients, oauthCodes } from './schema.js'
import type { ExchangeTokenInput } from './types.js'
import {
  createLegacyTestDb,
  createTestDb,
  getOAuthCodeRecord,
  getOAuthTokenRecord,
  registerTestClient,
} from './test-fixture.js'

describe('auth/oauth-provider', () => {
  const authorizationPrincipal = {
    subjectId: 'subject-123',
    tenantId: 'tenant-123',
  }

  it('registers a client and reads it back by id', async () => {
    const db = await createTestDb()
    const registered = await registerClient(db, {
      id: 'plugin-backend-core',
      name: 'Plugin Backend Core',
      redirectUris: ['https://plugin.example.com/oauth/callback'],
      scopes: ['plugin.read', 'plugin.write'],
      confidential: false,
    })

    expect(registered).toEqual({
      clientId: 'plugin-backend-core',
      clientSecret: undefined,
    })

    await expect(getClient(db, registered.clientId)).resolves.toMatchObject({
      id: 'plugin-backend-core',
      name: 'Plugin Backend Core',
      redirectUris: ['https://plugin.example.com/oauth/callback'],
      scopes: ['plugin.read', 'plugin.write'],
      confidential: false,
    })
  })

  it('takes redirect addresses only for https, this machine and app schemes', async () => {
    const db = await createTestDb()
    const register = (redirectUri: string) => registerClient(db, { name: 'App', redirectUris: [redirectUri], scopes: ['plugin.read'], confidential: false })
    for (const good of ['https://a.example/cb?x=1', 'http://127.0.0.1:5000/cb', 'http://[::1]/cb', 'http://localhost:3000/cb', 'com.example.app:/cb']) {
      await expect(register(good)).resolves.toMatchObject({ clientId: expect.any(String) })
    }
    for (const bad of ['javascript:alert(1)//', 'java\nscript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'http://evil.example/cb',
      'https://a.example/cb#f', 'https://a.example/cb\r\nX: 1', 'https://user:pw@a.example/cb', ' https://a.example/cb', '/cb']) {
      await expect(register(bad), bad).rejects.toBeInstanceOf(InvalidOAuthRedirectUrisError)
    }
  })

  it('issues no code for an unsafe address that was registered before', async () => {
    const db = await createTestDb()
    const redirectUri = 'javascript:alert(1)//'
    const client = await registerTestClient(db)
    await db.update(oauthClients).set({ redirectUris: JSON.stringify([redirectUri]) }).where(eq(oauthClients.id, client.clientId))
    await expect(authorize(db, {
      clientId: client.clientId, redirectUri, codeChallenge: await deriveCodeChallengeS256('pkce-verifier-unsafe'), codeChallengeMethod: 'S256', scope: 'plugin.read',
    }, authorizationPrincipal)).rejects.toBeInstanceOf(OAuthRedirectUriMismatchError)
  })

  it('authorizes a client and persists a code bound to the PKCE challenge', async () => {
    const db = await createTestDb()
    const client = await registerTestClient(db)
    const verifier = 'pkce-verifier-authorize'
    const challenge = await deriveCodeChallengeS256(verifier)
    const clientDetails = await getClient(db, client.clientId)

    const authorized = await authorize(db, {
      clientId: client.clientId,
      redirectUri: clientDetails?.redirectUris[0]!,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      scope: 'plugin.read',
    }, authorizationPrincipal)

    expect(authorized.code).toBeTruthy()

    const codeRecord = await getOAuthCodeRecord(db, authorized.code)
    expect(codeRecord).toMatchObject({
      clientId: client.clientId,
      redirectUri: clientDetails?.redirectUris[0],
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      scope: 'plugin.read',
      subjectId: authorizationPrincipal.subjectId,
      tenantId: authorizationPrincipal.tenantId,
      usedAt: null,
    })
  })

  it('persists a snapshot when the authorization principal mutates during an await', async () => {
    const db = await createTestDb()
    const client = await registerTestClient(db)
    const verifier = 'pkce-verifier-principal-snapshot'
    const challenge = await deriveCodeChallengeS256(verifier)
    const clientDetails = await getClient(db, client.clientId)
    const principal = {
      subjectId: 'subject-before-await',
      tenantId: 'tenant-before-await',
    }

    const authorization = authorize(db, {
      clientId: client.clientId,
      redirectUri: clientDetails?.redirectUris[0]!,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      scope: 'plugin.read',
    }, principal)
    principal.subjectId = 'subject-after-await'
    principal.tenantId = 'tenant-after-await'

    const codeRecord = await getOAuthCodeRecord(db, (await authorization).code)
    expect(codeRecord).toMatchObject({
      subjectId: 'subject-before-await',
      tenantId: 'tenant-before-await',
    })
  })

  it('exchanges a valid verifier for a bearer access token', async () => {
    const db = await createTestDb()
    const client = await registerTestClient(db)
    const verifier = 'pkce-verifier-token'
    const challenge = await deriveCodeChallengeS256(verifier)
    const clientDetails = await getClient(db, client.clientId)
    const authorized = await authorize(db, {
      clientId: client.clientId,
      redirectUri: clientDetails?.redirectUris[0]!,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      scope: 'plugin.read plugin.write',
    }, authorizationPrincipal)

    const token = await exchangeToken(db, {
      code: authorized.code,
      codeVerifier: verifier,
      clientId: client.clientId,
      redirectUri: clientDetails?.redirectUris[0]!,
    })

    expect(token).toMatchObject({
      token: { tokenType: 'Bearer', expiresIn: 3600 },
      authorizationPrincipal,
    })
    expect(token.token.accessToken.split('.')).toHaveLength(2)

    const tokenRecord = await getOAuthTokenRecord(db, token.token.accessToken)
    expect(tokenRecord).toMatchObject({
      clientId: client.clientId,
      scope: 'plugin.read plugin.write',
      tokenType: 'Bearer',
    })
    expect(tokenRecord?.accessTokenHash).not.toBe(token.token.accessToken)
  })

  it('rejects an exchange with the wrong PKCE verifier', async () => {
    const db = await createTestDb()
    const client = await registerTestClient(db)
    const verifier = 'pkce-verifier-right'
    const challenge = await deriveCodeChallengeS256(verifier)
    const clientDetails = await getClient(db, client.clientId)
    const authorized = await authorize(db, {
      clientId: client.clientId,
      redirectUri: clientDetails?.redirectUris[0]!,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      scope: 'plugin.read',
    }, authorizationPrincipal)

    await expect(
      exchangeToken(db, {
        code: authorized.code,
        codeVerifier: 'pkce-verifier-wrong',
        clientId: client.clientId,
        redirectUri: clientDetails?.redirectUris[0]!,
      }),
    ).rejects.toMatchObject({
      name: 'InvalidOAuthCodeVerifierError',
      code: 'OAUTH_CODE_VERIFIER_INVALID',
    })
  })

  it('rejects an exchange whose redirect URI differs from the one the code was issued against', async () => {
    const db = await createTestDb()
    const client = await registerTestClient(db)
    const verifier = 'pkce-verifier-redirect-mismatch'
    const challenge = await deriveCodeChallengeS256(verifier)
    const clientDetails = await getClient(db, client.clientId)
    const authorized = await authorize(db, {
      clientId: client.clientId,
      redirectUri: clientDetails?.redirectUris[0]!,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      scope: 'plugin.read',
    }, authorizationPrincipal)

    await expect(
      exchangeToken(db, {
        code: authorized.code,
        codeVerifier: verifier,
        clientId: client.clientId,
        redirectUri: 'https://attacker.example.com/oauth/callback',
      }),
    ).rejects.toMatchObject({
      name: 'OAuthRedirectUriMismatchError',
      code: 'OAUTH_REDIRECT_URI_MISMATCH',
    })

    await expect(getOAuthCodeRecord(db, authorized.code)).resolves.toMatchObject({
      usedAt: null,
    })
  })

  it('rejects a second exchange for the same code', async () => {
    const db = await createTestDb()
    const client = await registerTestClient(db)
    const verifier = 'pkce-verifier-single-use'
    const challenge = await deriveCodeChallengeS256(verifier)
    const clientDetails = await getClient(db, client.clientId)
    const authorized = await authorize(db, {
      clientId: client.clientId,
      redirectUri: clientDetails?.redirectUris[0]!,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      scope: 'plugin.read',
    }, authorizationPrincipal)

    await exchangeToken(db, {
      code: authorized.code,
      codeVerifier: verifier,
      clientId: client.clientId,
      redirectUri: clientDetails?.redirectUris[0]!,
    })

    await expect(
      exchangeToken(db, {
        code: authorized.code,
        codeVerifier: verifier,
        clientId: client.clientId,
        redirectUri: clientDetails?.redirectUris[0]!,
      }),
    ).rejects.toMatchObject({
      name: 'OAuthCodeAlreadyUsedError',
      code: 'OAUTH_CODE_ALREADY_USED',
    })
  })

  it('rolls back code consumption when access-token insertion fails', async () => {
    const db = await createTestDb()
    const client = await registerTestClient(db)
    const verifier = 'pkce-verifier-token-insert-rollback'
    const challenge = await deriveCodeChallengeS256(verifier)
    const clientDetails = await getClient(db, client.clientId)
    const authorized = await authorize(db, {
      clientId: client.clientId,
      redirectUri: clientDetails?.redirectUris[0]!,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      scope: 'plugin.read',
    }, authorizationPrincipal)

    await db.execute(sql.raw(`
      CREATE FUNCTION reject_oauth_token_insert() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'forced oauth token insert failure';
      END;
      $$
    `))
    await db.execute(sql.raw(`
      CREATE TRIGGER reject_oauth_token_insert
      BEFORE INSERT ON oauth_tokens
      FOR EACH ROW EXECUTE FUNCTION reject_oauth_token_insert()
    `))

    await expect(exchangeToken(db, {
      code: authorized.code,
      codeVerifier: verifier,
      clientId: client.clientId,
      redirectUri: clientDetails?.redirectUris[0]!,
    })).rejects.toThrow()
    await expect(getOAuthCodeRecord(db, authorized.code)).resolves.toMatchObject({
      usedAt: null,
    })

    await db.execute(sql.raw('DROP TRIGGER reject_oauth_token_insert ON oauth_tokens'))
    await db.execute(sql.raw('DROP FUNCTION reject_oauth_token_insert()'))
    await expect(exchangeToken(db, {
      code: authorized.code,
      codeVerifier: verifier,
      clientId: client.clientId,
      redirectUri: clientDetails?.redirectUris[0]!,
    })).resolves.toMatchObject({
      token: { tokenType: 'Bearer' },
    })
  })

  // PGlite serializes on one connection: this proves the interleaved-await path,
  // not a real multi-connection READ COMMITTED race.
  it('allows exactly one winner when two exchanges are issued without awaiting the first', async () => {
    const db = await createTestDb()
    const client = await registerTestClient(db)
    const verifier = 'pkce-verifier-concurrent-exchange'
    const challenge = await deriveCodeChallengeS256(verifier)
    const clientDetails = await getClient(db, client.clientId)
    const authorized = await authorize(db, {
      clientId: client.clientId,
      redirectUri: clientDetails?.redirectUris[0]!,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      scope: 'plugin.read',
    }, authorizationPrincipal)
    const exchange = () => exchangeToken(db, {
      code: authorized.code,
      codeVerifier: verifier,
      clientId: client.clientId,
      redirectUri: clientDetails?.redirectUris[0]!,
    })

    const results = await Promise.allSettled([exchange(), exchange()])
    const fulfilled = results.filter((result) => result.status === 'fulfilled')
    const rejected = results.filter((result) => result.status === 'rejected')

    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect(rejected[0]).toMatchObject({
      reason: {
        name: 'OAuthCodeAlreadyUsedError',
        code: 'OAUTH_CODE_ALREADY_USED',
      },
    })
  })

  it('rejects the plain PKCE method', async () => {
    const db = await createTestDb()
    const client = await registerTestClient(db)
    const clientDetails = await getClient(db, client.clientId)

    await expect(
      authorize(db, {
        clientId: client.clientId,
        redirectUri: clientDetails?.redirectUris[0]!,
        codeChallenge: 'plain-challenge',
        codeChallengeMethod: 'plain' as 'S256',
        scope: 'plugin.read',
      }, authorizationPrincipal),
    ).rejects.toMatchObject({
      name: 'UnsupportedCodeChallengeMethodError',
      code: 'OAUTH_UNSUPPORTED_CODE_CHALLENGE_METHOD',
    })
  })

  it('returns a client secret once for a confidential client and stores only its hash', async () => {
    const db = await createTestDb()
    const registered = await registerClient(db, {
      id: 'confidential-client',
      name: 'Confidential Client',
      redirectUris: ['https://plugin.example.com/oauth/callback'],
      scopes: ['plugin.read'],
      confidential: true,
    })

    expect(registered.clientId).toBe('confidential-client')
    expect(registered.clientSecret).toBeTruthy()

    await expect(getClient(db, registered.clientId)).resolves.toMatchObject({
      id: 'confidential-client',
      confidential: true,
    })
  })

  it('exchanges a code for a confidential client when the client secret is correct', async () => {
    const db = await createTestDb()
    const registered = await registerClient(db, {
      id: 'confidential-client',
      name: 'Confidential Client',
      redirectUris: ['https://plugin.example.com/oauth/callback'],
      scopes: ['plugin.read'],
      confidential: true,
    })
    const verifier = 'pkce-verifier-confidential'
    const challenge = await deriveCodeChallengeS256(verifier)
    const client = await getClient(db, registered.clientId)
    const authorized = await authorize(db, {
      clientId: registered.clientId,
      redirectUri: client?.redirectUris[0]!,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      scope: 'plugin.read',
    }, authorizationPrincipal)

    const token = await exchangeToken(db, {
      code: authorized.code,
      codeVerifier: verifier,
      clientId: registered.clientId,
      redirectUri: client?.redirectUris[0]!,
      clientSecret: registered.clientSecret,
    })

    expect(token.token.tokenType).toBe('Bearer')
  })

  it('rejects a confidential exchange when the client secret is missing', async () => {
    const db = await createTestDb()
    const registered = await registerClient(db, {
      id: 'confidential-client',
      name: 'Confidential Client',
      redirectUris: ['https://plugin.example.com/oauth/callback'],
      scopes: ['plugin.read'],
      confidential: true,
    })
    const verifier = 'pkce-verifier-missing-secret'
    const challenge = await deriveCodeChallengeS256(verifier)
    const client = await getClient(db, registered.clientId)
    const authorized = await authorize(db, {
      clientId: registered.clientId,
      redirectUri: client?.redirectUris[0]!,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      scope: 'plugin.read',
    }, authorizationPrincipal)

    await expect(
      exchangeToken(db, {
        code: authorized.code,
        codeVerifier: verifier,
        clientId: registered.clientId,
        redirectUri: client?.redirectUris[0]!,
      }),
    ).rejects.toMatchObject({
      name: 'MissingOAuthClientSecretError',
      code: 'OAUTH_CLIENT_SECRET_MISSING',
    })
  })

  it('rejects a confidential exchange when the client secret is wrong', async () => {
    const db = await createTestDb()
    const registered = await registerClient(db, {
      id: 'confidential-client',
      name: 'Confidential Client',
      redirectUris: ['https://plugin.example.com/oauth/callback'],
      scopes: ['plugin.read'],
      confidential: true,
    })
    const verifier = 'pkce-verifier-wrong-secret'
    const challenge = await deriveCodeChallengeS256(verifier)
    const client = await getClient(db, registered.clientId)
    const authorized = await authorize(db, {
      clientId: registered.clientId,
      redirectUri: client?.redirectUris[0]!,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      scope: 'plugin.read',
    }, authorizationPrincipal)

    await expect(
      exchangeToken(db, {
        code: authorized.code,
        codeVerifier: verifier,
        clientId: registered.clientId,
        redirectUri: client?.redirectUris[0]!,
        clientSecret: 'wrong-secret',
      }),
    ).rejects.toMatchObject({
      name: 'InvalidOAuthClientSecretError',
      code: 'OAUTH_CLIENT_SECRET_INVALID',
    })
  })

  it('returns only the persisted authorization principal when exchange input injects a tenant', async () => {
    const db = await createTestDb()
    const client = await registerTestClient(db)
    const verifier = 'pkce-verifier-principal-override'
    const challenge = await deriveCodeChallengeS256(verifier)
    const clientDetails = await getClient(db, client.clientId)
    const authorized = await authorize(db, {
      clientId: client.clientId,
      redirectUri: clientDetails?.redirectUris[0]!,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      scope: 'plugin.read',
    }, authorizationPrincipal)

    const token = await exchangeToken(db, {
      code: authorized.code,
      codeVerifier: verifier,
      clientId: client.clientId,
      redirectUri: clientDetails?.redirectUris[0]!,
      // @ts-expect-error ExchangeTokenInput must not accept ownership overrides.
      tenantId: 'attacker-tenant',
    } satisfies ExchangeTokenInput)

    expect(token.authorizationPrincipal).toEqual(authorizationPrincipal)
  })

  it('rejects a legacy authorization code without a persisted principal', async () => {
    const db = await createLegacyTestDb()
    const client = await registerTestClient(db)
    const verifier = 'pkce-verifier-legacy-unbound'
    const challenge = await deriveCodeChallengeS256(verifier)
    const clientDetails = await getClient(db, client.clientId)
    const authorized = await authorize(db, {
      clientId: client.clientId,
      redirectUri: clientDetails?.redirectUris[0]!,
      codeChallenge: challenge,
      codeChallengeMethod: 'S256',
      scope: 'plugin.read',
    }, authorizationPrincipal)

    await db.update(oauthCodes).set({
      subjectId: null,
      tenantId: null,
    }).where(eq(oauthCodes.id, (await getOAuthCodeRecord(db, authorized.code))?.id!))

    await expect(exchangeToken(db, {
      code: authorized.code,
      codeVerifier: verifier,
      clientId: client.clientId,
      redirectUri: clientDetails?.redirectUris[0]!,
    })).rejects.toMatchObject({
      name: 'OAuthCodePrincipalMissingError',
      code: 'OAUTH_CODE_PRINCIPAL_MISSING',
    })
  })
})
