import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { bindReferralOnSignup, isReferralSettingsNotFoundError } from '../attribution.js'
import { fraudEventsTable, referralsTable } from '../schema.js'
import { createReferralLink, createUser, seedReferralSettings } from '../test/fixtures.js'
import { closeTestDb, makeTestDb, resetTables, type TestDb } from '../test/pglite-db.js'
import { createPgliteFraudHostStore } from '../test/host-store-fixture.js'
import { isFraudContextError } from './errors.js'
import { getAdaptersForPoint, registerAdapter, resetAdaptersForTest, runFraudPipeline } from './registry.js'
import { registerFraudAdapters, resetFraudAdapterRegistrationForTest } from './register-all.js'

let db: TestDb
beforeAll(async () => { db = await makeTestDb() })
beforeEach(async () => {
  resetAdaptersForTest()
  resetFraudAdapterRegistrationForTest()
  await resetTables(db)
  await seedReferralSettings(db)
})
afterAll(async () => { resetAdaptersForTest(); resetFraudAdapterRegistrationForTest(); await closeTestDb() })

describe('required signup screening', () => {
  it('holds an unscreened required signup while retaining ordinary signup availability', async () => {
    const base = { point: 'SIGNUP' as const, ctx: {}, db, userId: crypto.randomUUID(), fraudConfig: {}, persistEvents: false }
    const required = { ...base, requireEvaluation: true }
    expect(await runFraudPipeline(required)).toEqual({ action: 'hold', signals: [] })
    expect(await runFraudPipeline(base)).toEqual({ action: 'pass', signals: [] })
  })

  it('holds when every registered signup evaluator is disabled', async () => {
    registerAdapter({ key: 'disabled', points: ['SIGNUP'], async evaluate() { throw new Error('must not run') } })
    const input = { point: 'SIGNUP' as const, ctx: {}, db, userId: crypto.randomUUID(),
      fraudConfig: { disabled: { enabled: false } }, persistEvents: false, requireEvaluation: true }
    expect(await runFraudPipeline(input)).toEqual({ action: 'hold', signals: [] })
  })

  it('records a safe required hold on adapter failure even with a configured pass cap', async () => {
    const user = await createUser(db)
    registerAdapter({ key: 'source-failure', points: ['SIGNUP'], async evaluate() { throw new Error('private-signup-source-token') } })
    const logger = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const input = { point: 'SIGNUP' as const, ctx: {}, db, userId: user.id,
        fraudConfig: { 'source-failure': { enabled: true, action: 'pass' as const } }, requireEvaluation: true }
      expect(await runFraudPipeline(input)).toMatchObject({ action: 'hold', signals: [
        { adapter: 'source-failure', action: 'hold', codes: ['adapter_error'] },
      ] })
      const events = await db.select().from(fraudEventsTable).where(eq(fraudEventsTable.userId, user.id))
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({ decisionPoint: 'signup', action: 'hold', codes: ['adapter_error'] })
      expect(JSON.stringify(events)).not.toContain('private-signup-source-token')
      expect(logger.mock.calls.flat().map(String).join(' ')).not.toContain('private-signup-source-token')
    } finally { logger.mockRestore() }
  })

  it('cannot turn off EARN fail-closed behavior', async () => {
    const input = { point: 'EARN' as const, ctx: {}, db, userId: crypto.randomUUID(),
      fraudConfig: {}, persistEvents: false, requireEvaluation: false }
    expect(await runFraudPipeline(input)).toEqual({ action: 'hold', signals: [] })
  })

  it('rejects a malformed required-evaluation flag rather than interpreting it as optional', async () => {
    const input = { point: 'SIGNUP' as const, ctx: {}, db, userId: crypto.randomUUID(),
      fraudConfig: {}, persistEvents: false, requireEvaluation: 'true' as unknown as boolean }
    await expect(runFraudPipeline(input)).rejects.toSatisfy(isFraudContextError)
  })

  it('preserves a real canonical-email block rather than replacing screening with a verdict callback', async () => {
    const owner = await createUser(db)
    const user = await createUser(db, { email: 'dup.licate+new@gmail.com' })
    const link = await createReferralLink(db, owner.id)
    await db.execute(sql`UPDATE users SET email_canonical_index='duplicate@gmail.com' WHERE id=${owner.id}::uuid`)
    const input = { refereeUserId: user.id, refereeEmail: user.email, linkId: link.id,
      host: createPgliteFraudHostStore(db), requireScreening: true }
    expect(await bindReferralOnSignup(db, input)).toBeNull()
    expect(await db.select().from(referralsTable)).toHaveLength(0)
    expect((await db.select().from(fraudEventsTable)).some(event => event.codes.includes('CANONICAL_EMAIL_EXISTS'))).toBe(true)
  })

  it('quarantines required binding on an actual data-reader failure without blocking ordinary binding', async () => {
    const owner = await createUser(db), requiredUser = await createUser(db), ordinaryUser = await createUser(db)
    const link = await createReferralLink(db, owner.id)
    const host = { ...createPgliteFraudHostStore(db),
      async findExistingUserIdByEmailCanonical(): Promise<string | undefined> { throw new Error('private-directory-outage') } }
    const logger = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const input = { refereeUserId: requiredUser.id, refereeEmail: requiredUser.email, linkId: link.id, host, requireScreening: true }
      const required = await bindReferralOnSignup(db, input)
      expect(required?.quarantinedAt).toBeInstanceOf(Date)
      const ordinary = await bindReferralOnSignup(db, { refereeUserId: ordinaryUser.id, refereeEmail: ordinaryUser.email, linkId: link.id, host })
      expect(ordinary?.quarantinedAt).toBeNull()
      expect(await db.select().from(referralsTable)).toHaveLength(2)
      expect(JSON.stringify(await db.select().from(fraudEventsTable))).not.toContain('private-directory-outage')
    } finally { logger.mockRestore() }
  })

  it('does not allow an all-disabled signup configuration to authorize an incentive binding', async () => {
    const owner = await createUser(db), user = await createUser(db)
    const link = await createReferralLink(db, owner.id)
    registerFraudAdapters()
    const config = Object.fromEntries(getAdaptersForPoint('SIGNUP').map(adapter => [adapter.key, { enabled: false }]))
    await db.execute(sql`UPDATE referral_settings SET fraud_config=${JSON.stringify(config)}::jsonb WHERE id=1`)
    const input = { refereeUserId: user.id, refereeEmail: user.email, linkId: link.id,
      host: createPgliteFraudHostStore(db), requireScreening: true }
    expect((await bindReferralOnSignup(db, input))?.quarantinedAt).toBeInstanceOf(Date)
  })

  it('captures required binding policy before an asynchronous identity read', async () => {
    const owner = await createUser(db), user = await createUser(db)
    const link = await createReferralLink(db, owner.id)
    const original = createPgliteFraudHostStore(db)
    const input = { refereeUserId: user.id, refereeEmail: user.email, linkId: link.id, host: original, requireScreening: true }
    input.host = { ...original,
      async getPhoneBlindIndexes(ids) { input.requireScreening = false; return original.getPhoneBlindIndexes(ids) },
      async findExistingUserIdByEmailCanonical(): Promise<string | undefined> { throw new Error('private-source-failure') },
    }
    const logger = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try { expect((await bindReferralOnSignup(db, input))?.quarantinedAt).toBeInstanceOf(Date) }
    finally { logger.mockRestore() }
  })

  it('rejects a malformed binding flag before link or identity effects', async () => {
    const host = createPgliteFraudHostStore(db)
    const observed = vi.spyOn(host, 'getPhoneBlindIndexes')
    const input = { refereeUserId: crypto.randomUUID(), linkId: crypto.randomUUID(), host,
      requireScreening: 'true' as unknown as boolean }
    await expect(bindReferralOnSignup(db, input)).rejects.toSatisfy(isFraudContextError)
    expect(observed).not.toHaveBeenCalled()
    expect(await db.select().from(referralsTable)).toHaveLength(0)
  })

  it('captures the pipeline requirement before an evaluator can mutate the caller-owned input', async () => {
    const input = { point: 'SIGNUP' as const, ctx: {}, db, userId: crypto.randomUUID(),
      fraudConfig: {}, persistEvents: false, requireEvaluation: true }
    registerAdapter({ key: 'changes-input', points: ['SIGNUP'], async evaluate() {
      input.requireEvaluation = false
      await Promise.resolve()
      throw new Error('fixture evaluator failed')
    } })
    const logger = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      expect(await runFraudPipeline(input)).toMatchObject({ action: 'hold', signals: [{ codes: ['adapter_error'] }] })
    } finally { logger.mockRestore() }
  })

  it('refuses to approve when the required failure event cannot be persisted', async () => {
    const user = await createUser(db)
    registerAdapter({ key: 'fails-before-event', points: ['SIGNUP'], async evaluate() { throw new Error('source unavailable') } })
    await db.execute(sql`CREATE FUNCTION refuse_required_fraud_event() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture-event-failure'; END $$`)
    await db.execute(sql`CREATE TRIGGER refuse_required_fraud_event BEFORE INSERT ON fraud_events FOR EACH ROW EXECUTE FUNCTION refuse_required_fraud_event()`)
    const logger = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      await expect(db.transaction(tx => runFraudPipeline({ point: 'SIGNUP', ctx: {}, db: tx, userId: user.id,
        fraudConfig: {}, requireEvaluation: true }))).rejects.toBeDefined()
      expect(await db.select().from(fraudEventsTable)).toHaveLength(0)
      expect(await db.select().from(referralsTable)).toHaveLength(0)
    } finally {
      logger.mockRestore()
      await db.execute(sql`DROP TRIGGER refuse_required_fraud_event ON fraud_events`)
      await db.execute(sql`DROP FUNCTION refuse_required_fraud_event()`)
    }
  })

  it('keeps absent settings fail-loud with no referral effect', async () => {
    const owner = await createUser(db), user = await createUser(db)
    const link = await createReferralLink(db, owner.id)
    await db.execute(sql`DELETE FROM referral_settings`)
    const input = { refereeUserId: user.id, refereeEmail: user.email, linkId: link.id,
      host: createPgliteFraudHostStore(db), requireScreening: true }
    await expect(bindReferralOnSignup(db, input)).rejects.toSatisfy(isReferralSettingsNotFoundError)
    expect(await db.select().from(referralsTable)).toHaveLength(0)
  })
})
