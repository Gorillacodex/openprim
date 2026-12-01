import { eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { createPgliteClient } from '@openprim/db/pglite'

// Spy on the engine's built-in hashing so the tests can prove the port replaces it entirely.
vi.mock('./password.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./password.js')>()
  return {
    ...actual,
    hashPassword: vi.fn(actual.hashPassword),
    verifyPassword: vi.fn(actual.verifyPassword),
    buildVerificationSentinel: vi.fn(actual.buildVerificationSentinel),
    shouldUpgradeHash: vi.fn(actual.shouldUpgradeHash),
  }
})

import * as builtin from './password.js'
import { authUsers, createCustomEngine, customAuthSchema, InvalidEngineConfigError, type PasswordHasher } from './index.js'
import { CREATE_AUTH_USERS, CREATE_SERVICE_TOKENS, CREATE_USER_SESSIONS } from './test-ddl.js'

const JWT_SECRET = 'engine-test-secret'

/**
 * A port in its own format, like neogika's PasswordHashingPort: `verify` throws on any stored
 * value it did not make (neogika throws auth.invalid_hash_format before any key derivation).
 */
function fakeHasher(opts: { rehashNeeded?: boolean } = {}) {
  let n = 0
  const hasher = {
    hash: vi.fn(async (password: string) => `port$${n++}$${password}`),
    verify: vi.fn(async (password: string, stored: string) => {
      const parts = stored.split('$')
      if (parts.length !== 3 || parts[0] !== 'port') throw new Error('auth.invalid_hash_format')
      return { ok: parts[2] === password, rehashNeeded: opts.rehashNeeded ?? false }
    }),
  } satisfies PasswordHasher
  return hasher
}

async function setup(passwordHasher: PasswordHasher) {
  const db = createPgliteClient({ schema: customAuthSchema })
  await db.execute(CREATE_AUTH_USERS)
  await db.execute(CREATE_USER_SESSIONS)
  await db.execute(CREATE_SERVICE_TOKENS)
  const engine = createCustomEngine({ db, jwtSecrets: [JWT_SECRET], passwordHasher })
  return { db, engine }
}

async function storedHash(db: Awaited<ReturnType<typeof setup>>['db'], email: string) {
  const [row] = await db.select().from(authUsers).where(eq(authUsers.email, email))
  return row?.passwordHash
}

function expectBuiltinUnused() {
  expect(builtin.hashPassword).not.toHaveBeenCalled()
  expect(builtin.verifyPassword).not.toHaveBeenCalled()
  expect(builtin.buildVerificationSentinel).not.toHaveBeenCalled()
  expect(builtin.shouldUpgradeHash).not.toHaveBeenCalled()
}

describe('createCustomEngine with passwordHasher', () => {
  it('builds without a pepper when passwordHasher is set', async () => {
    await expect(setup(fakeHasher())).resolves.toBeDefined()
  })

  it('still throws InvalidEngineConfigError without a pepper when passwordHasher is not set', () => {
    const db = createPgliteClient({ schema: customAuthSchema })
    let caught: unknown
    try {
      createCustomEngine({ db, jwtSecrets: [JWT_SECRET] })
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(InvalidEngineConfigError)
    expect((caught as InvalidEngineConfigError).field).toBe('pepper')
  })

  it('hashes on sign-up and verifies on sign-in through the port', async () => {
    vi.clearAllMocks()
    const hasher = fakeHasher()
    const { db, engine } = await setup(hasher)

    await engine.createUser({ email: 'agent@example.com', password: 'pw-1' })
    expect(hasher.hash).toHaveBeenCalledWith('pw-1')
    const stored = await storedHash(db, 'agent@example.com')
    expect(stored).toBe(await hasher.hash.mock.results[0]!.value)

    await expect(engine.signIn({ email: 'agent@example.com', password: 'pw-1' })).resolves.toBeDefined()
    expect(hasher.verify).toHaveBeenLastCalledWith('pw-1', stored)

    await expect(engine.signIn({ email: 'agent@example.com', password: 'wrong' })).rejects.toMatchObject({
      reason: 'bad_credentials',
    })
    await expect(engine.verifyPassword('pw-1', stored!)).resolves.toBe(true)
    await expect(engine.verifyPassword('wrong', stored!)).resolves.toBe(false)
    expectBuiltinUnused()
  })

  it('hashes on password change through the port', async () => {
    vi.clearAllMocks()
    const hasher = fakeHasher()
    const { db, engine } = await setup(hasher)
    const { userId } = await engine.createUser({ email: 'agent@example.com', password: 'old' })

    hasher.hash.mockClear()
    await engine.setPassword(userId, 'new')
    expect(hasher.hash).toHaveBeenCalledExactlyOnceWith('new')
    expect(await storedHash(db, 'agent@example.com')).toBe(await hasher.hash.mock.results[0]!.value)
    await expect(engine.signIn({ email: 'agent@example.com', password: 'new' })).resolves.toBeDefined()
    expectBuiltinUnused()
  })

  it('unknown and disabled emails run exactly one port verify against the port-made dummy, never throw, and reject with bad_credentials', async () => {
    vi.clearAllMocks()
    const hasher = fakeHasher()
    const { db, engine } = await setup(hasher)
    await engine.createUser({ email: 'off@example.com', password: 'pw' })
    await db.update(authUsers).set({ status: 'disabled' }).where(eq(authUsers.email, 'off@example.com'))
    hasher.hash.mockClear()

    for (const email of ['ghost@example.com', 'other-ghost@example.com', 'off@example.com']) {
      hasher.verify.mockClear()
      await expect(engine.signIn({ email, password: 'guess' })).rejects.toMatchObject({
        name: 'InvalidSessionError',
        reason: 'bad_credentials',
      })
      expect(hasher.verify).toHaveBeenCalledTimes(1)
      const [password, stored] = hasher.verify.mock.calls[0]!
      expect(password).toBe('guess')
      // The dummy is the port's own hash of a random value, so verifying it costs a real verify.
      expect(stored).toBe(await hasher.hash.mock.results[0]!.value)
      expect(hasher.verify.mock.results[0]!.type).toBe('return')
      await expect(hasher.verify.mock.results[0]!.value).resolves.toEqual({ ok: false, rehashNeeded: false })
    }

    // The dummy is made once per engine: one port hash call across all three sign-ins.
    expect(hasher.hash).toHaveBeenCalledTimes(1)
    expect(hasher.hash.mock.calls[0]![0]).not.toBe('guess')
    expectBuiltinUnused()
  })

  it('rehashNeeded: true stores a new port hash', async () => {
    vi.clearAllMocks()
    const hasher = fakeHasher({ rehashNeeded: true })
    const { db, engine } = await setup(hasher)
    await engine.createUser({ email: 'agent@example.com', password: 'pw' })
    const before = await storedHash(db, 'agent@example.com')

    hasher.hash.mockClear()
    await engine.signIn({ email: 'agent@example.com', password: 'pw' })
    expect(hasher.hash).toHaveBeenCalledExactlyOnceWith('pw')
    const after = await storedHash(db, 'agent@example.com')
    expect(after).not.toBe(before)
    expect(after).toBe(await hasher.hash.mock.results[0]!.value)
    expectBuiltinUnused()
  })

  it('rehashNeeded: false stores nothing', async () => {
    vi.clearAllMocks()
    const hasher = fakeHasher({ rehashNeeded: false })
    const { db, engine } = await setup(hasher)
    await engine.createUser({ email: 'agent@example.com', password: 'pw' })
    const before = await storedHash(db, 'agent@example.com')

    hasher.hash.mockClear()
    await engine.signIn({ email: 'agent@example.com', password: 'pw' })
    expect(hasher.hash).not.toHaveBeenCalled()
    expect(await storedHash(db, 'agent@example.com')).toBe(before)
    expectBuiltinUnused()
  })
})
