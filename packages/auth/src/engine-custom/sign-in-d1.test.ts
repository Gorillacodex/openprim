import type { TransactionalDatabase } from '@openprim/db'
import { createD1Client } from '@openprim/db/sqlite/d1'
import { sql } from 'drizzle-orm'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createCustomEngine, customAuthSchema, type PasswordHasher } from './index.js'
import { authUsersCreationSql, userSessionsCreationSql } from './schema.js'

describe('custom auth sign-in on native D1', () => {
  const credentials = { email: 'editor@example.test', password: 'fixture-only password' }
  let worker: Miniflare
  let db: ReturnType<typeof createD1Client<typeof customAuthSchema>>

  beforeAll(async () => {
    worker = new Miniflare({
      modules: true,
      script: 'export default { fetch: () => new Response("ready") }',
      d1Databases: { AUTH: 'auth-sign-in' },
    })
    db = createD1Client(await worker.getD1Database('AUTH'), { schema: customAuthSchema })
    for (const ddl of [authUsersCreationSql(), userSessionsCreationSql()]) {
      await db.execute(sql.raw(ddl.replaceAll('timestamptz', 'text')))
    }
  })

  beforeEach(async () => {
    await db.execute(sql`delete from user_sessions`)
    await db.execute(sql`delete from auth_users`)
  })

  afterAll(async () => worker?.dispose())

  function connect(passwordHasher?: PasswordHasher) {
    // The existing host bridge uses only query methods for issuance. D1 exposes no callback transaction.
    const hostBridge = db as unknown as TransactionalDatabase<typeof customAuthSchema>
    const config = { db: hostBridge, jwtSecrets: ['fixture-only signing key'] }
    return passwordHasher
      ? createCustomEngine({ ...config, passwordHasher })
      : createCustomEngine({ ...config, pepper: { currentVersion: 'v1', secrets: { v1: 'fixture-only pepper' } } })
  }

  it('stores a guarded session and verifies its signed access token', async () => {
    const engine = connect()
    const { userId } = await engine.createUser({ ...credentials, roles: ['editor'] })
    const result = await engine.signIn(credentials)
    expect(result.principal).toMatchObject({ userId, roles: ['editor'] })
    expect(await engine.verifySession(result.accessToken)).toEqual(result.principal)
    const rows = await db.execute<{ user_id: string; status: string; expires_at: string }>(sql`
      select user_id, status, expires_at from user_sessions where id = ${result.principal.sessionId}
    `)
    expect(rows).toMatchObject([{ user_id: userId, status: 'active' }])
    const expiry = rows[0]!.expires_at
    expect(expiry).toBe(new Date(expiry).toISOString())
    expect(Date.parse(expiry)).toBeGreaterThan(Date.now())
  })

  it.each([
    ['session version', sql`session_version = session_version + 1`],
    ['roles', sql`roles = '["viewer"]'`],
    ['password hash', sql`password_hash = 'replacement'`],
    ['status', sql`status = 'disabled'`],
  ] as const)('rejects issuance when the %s changes after the credential check', async (_field, assignment) => {
    let userId = ''
    const engine = connect({
      hash: async password => `fixture:${password}`,
      verify: async (password, stored) => {
        const ok = stored === `fixture:${password}`
        await db.execute(sql`update auth_users set ${assignment} where id = ${userId}`)
        return { ok, rehashNeeded: false }
      },
    })
    userId = (await engine.createUser({ ...credentials, roles: ['editor'] })).userId
    await expect(engine.signIn(credentials)).rejects.toMatchObject({ name: 'InvalidSessionError', reason: 'session_ended' })
    expect(await db.execute(sql`select id from user_sessions`)).toHaveLength(0)
  })
})
