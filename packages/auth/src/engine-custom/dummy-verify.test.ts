import { describe, expect, it } from 'vitest'
import { createPgliteClient } from '@openprim/db/pglite'
import { createCustomEngine, customAuthSchema, type PasswordHasher } from './index.js'
import { CREATE_AUTH_USERS, CREATE_SERVICE_TOKENS, CREATE_USER_SESSIONS } from './test-ddl.js'

// A host may build an engine per request over one hashing port. The unknown-address branch must then cost what a wrong
// password on a real account costs (one verify), from the first request of every engine: the dummy hash belongs to the
// port, not to the engine, so a new engine doesn't spend a hash on it again.

describe('the dummy verification of an unknown address', () => {
  it('costs one verify and no hash on every engine over the same port, like a wrong password', async () => {
    const db = createPgliteClient({ schema: customAuthSchema })
    await db.execute(CREATE_AUTH_USERS)
    await db.execute(CREATE_USER_SESSIONS)
    await db.execute(CREATE_SERVICE_TOKENS)
    const calls: string[] = []
    const port = {
      hash: async (password: string) => { calls.push('hash'); return 'port$' + password },
      verify: async (password: string, stored: string) => { calls.push('verify'); return { ok: stored === 'port$' + password, rehashNeeded: false } },
    } satisfies PasswordHasher
    const engine = () => createCustomEngine({ db, jwtSecrets: ['dummy-secret'], passwordHasher: port })
    await engine().createUser({ email: 'staff@example.com', password: 'the right one' })
    await engine().signIn({ email: 'nobody@example.com', password: 'warm-up' }).catch(() => undefined)

    const costOf = async (email: string) => {
      calls.length = 0
      await expect(engine().signIn({ email, password: 'a wrong one' })).rejects.toMatchObject({ name: 'InvalidSessionError' })
      return [...calls]
    }
    expect(await costOf('nobody@example.com')).toEqual(['verify'])
    expect(await costOf('someone-else@example.com')).toEqual(['verify'])
    expect(await costOf('staff@example.com')).toEqual(['verify'])
  })
})
