import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { boolean, jsonb, pgTable, text } from 'drizzle-orm/pg-core'
import { createPgliteClient } from '@platform-modules/db/pglite'
import { isTransactionCapabilityError, type PostgresTransaction } from '@platform-modules/db'
import { promo, promoUserUsage } from './schema.js'
import { pushSchema } from './migrate.js'
import { recordRedemption } from './record-redemption.js'
import {
  createPromotion, replacePromotion, setPromotionActive, sealPromotionPolicy, getPromotion, listPromotions,
  reservePromotion, commitPromotion, releasePromotion, reconcilePromotion,
  getPromotionReservation, listExpiredPromotionReservations, pushPromotionLifecycleSchema,
  promotionLifecycleSchema, promoRecipient, promoReservation, promoReservationLine,
  PromotionLifecycleError, isPromotionLifecycleError,
  type PromotionDefinition, type PromotionCheckoutReader, type PromotionCheckoutState,
  type PromotionReservation, type ReservePromotionInput,
} from './lifecycle.js'

type StoredLine = { lineId: string; unitPrice: string; qty: number; vendorId: string | null; productId?: string; categoryIds?: string[]; tags?: string[] }
const checkoutSource = pgTable('promotion_test_checkout', {
  id: text('id').primaryKey(), userId: text('user_id'), state: text('state').$type<PromotionCheckoutState>().notNull(),
  currency: text('currency').notNull(), lines: jsonb('lines').$type<StoredLine[]>().notNull(),
  first: boolean('first').notNull(), member: boolean('member').notNull(),
})
const schema = { ...promotionLifecycleSchema, checkoutSource }
type Schema = typeof schema
const platform = { vendorId: null }
const vendor = { vendorId: 'seller-a' }
const otherVendor = { vendorId: 'seller-b' }
const buyer = 'buyer-a'
const otherBuyer = 'buyer-b'
let db: ReturnType<typeof createPgliteClient<Schema>>
const reader: PromotionCheckoutReader<Schema> = {
  async readCheckout(tx, checkoutId) {
    const [row] = await tx.select().from(checkoutSource).where(eq(checkoutSource.id, checkoutId)).for('update')
    return row ? { checkoutId: row.id, userId: row.userId, state: row.state,
      isFirstPurchase: row.first, isMember: row.member,
      cart: { currency: row.currency, lines: row.lines.map(line => ({ ...line, unitPrice: BigInt(line.unitPrice) })) } } : null
  },
}
function definition(code = 'WELCOME'): PromotionDefinition {
  return { code, kind: 'percentage', valueBps: 1000, scope: { kind: 'all' }, eligibility: {}, active: true, maxUses: 10, perUserCap: 2 }
}
async function create(patch: Partial<PromotionDefinition> = {}, recipients: string[] = [], scope = platform as { vendorId: string | null }, operationId = 'create-one') {
  return db.transaction(tx => createPromotion(tx, scope, { operationId, definition: { ...definition(), ...patch }, recipientUserIds: recipients }))
}
async function checkout(id = 'checkout-one', userId: string | null = buyer, state: PromotionCheckoutState = 'draft') {
  await db.insert(checkoutSource).values({ id, userId, state, currency: 'USD', first: true, member: false,
    lines: [{ lineId: 'line-a', unitPrice: '1001', qty: 1, vendorId: vendor.vendorId },
      { lineId: 'line-b', unitPrice: '999', qty: 1, vendorId: otherVendor.vendorId }] })
}
const reserveInput = (checkoutId = 'checkout-one', userId: string | null = buyer): ReservePromotionInput => ({ checkoutId, userId, code: 'WELCOME', vendorId: null, holdSeconds: 3600 })
const reserve = (checkoutId = 'checkout-one', userId: string | null = buyer) => db.transaction(tx => reservePromotion(tx, reader, reserveInput(checkoutId, userId)))
const target = (row: PromotionReservation) => ({ reservationId: row.reservationId, checkoutId: row.checkoutId, userId: row.userId })
async function state(value: PromotionCheckoutState, checkoutId = 'checkout-one') {
  await db.update(checkoutSource).set({ state: value }).where(eq(checkoutSource.id, checkoutId))
}
async function counts(promoId: string) {
  const [global] = await db.select().from(promo).where(eq(promo.id, promoId))
  const users = await db.select().from(promoUserUsage).where(eq(promoUserUsage.promoId, promoId))
  return { global: global?.uses, users }
}

beforeAll(async () => {
  db = createPgliteClient({ schema })
  await pushSchema(db)
  await pushPromotionLifecycleSchema(db)
  await db.execute(sql`CREATE TABLE promotion_test_checkout (
    id text PRIMARY KEY, user_id text, state text NOT NULL, currency text NOT NULL,
    lines jsonb NOT NULL, first boolean NOT NULL, member boolean NOT NULL
  )`)
})
beforeEach(async () => {
  await db.execute(sql`TRUNCATE promo_reservation_line, promo_reservation, promo_recipient, promo_user_usage, promo, promotion_test_checkout CASCADE`)
})
afterAll(async () => { await db?.$client.close() })

describe('commerce-promotions/lifecycle', () => {
  it('creates namespace-scoped promotions with server IDs and derived funding, ignoring raw ownership fields', async () => {
    const injected = { ...definition(), id: crypto.randomUUID(), vendorId: otherVendor.vendorId, funder: 'platform' }
    const a = await db.transaction(tx => createPromotion(tx, vendor, { operationId: 'create-one', definition: injected, recipientUserIds: [] }))
    const b = await create()
    expect(a.promotion).toMatchObject({ vendorId: vendor.vendorId, funder: 'vendor', code: 'WELCOME' })
    expect(a.promotion.id).not.toBe(injected.id)
    expect(b.promotion).toMatchObject({ vendorId: null, funder: 'platform' })
    expect(a.promotion.id).not.toBe(b.promotion.id)
  })

  it('replays original create identity without reactivating and rejects changed payloads or code collisions', async () => {
    const created = await create()
    const scoped = { ...platform, promoId: created.promotion.id }
    await db.transaction(tx => setPromotionActive(tx, scoped, false))
    expect((await create()).promotion.active).toBe(false)
    await expect(create({ valueBps: 2000 })).rejects.toMatchObject({ code: 'PROMOTION_CONFLICT' })
    await expect(create({}, [], platform, 'other-operation')).rejects.toMatchObject({ code: 'PROMOTION_CONFLICT' })
    expect(await db.select().from(promo)).toHaveLength(1)
  })

  it('reads and paginates only the authorized namespace and keeps code namespaces separate', async () => {
    const a = await create()
    await create({ code: 'SECOND' }, [], platform, 'second')
    const foreign = await create({}, [], vendor)
    expect(await getPromotion(db, { promoId: foreign.promotion.id, vendorId: null })).toBeNull()
    expect((await getPromotion(db, { promoId: a.promotion.id, vendorId: null }))?.uses).toBe(0)
    const page = await listPromotions(db, platform, { limit: 1 })
    expect(page.items).toHaveLength(1)
    expect(page.nextCursor).not.toBeNull()
    const next = await listPromotions(db, platform, { limit: 1, cursor: page.nextCursor! })
    expect(next.items).toHaveLength(1)
    expect(next.items[0]?.promotion.id).not.toBe(page.items[0]?.promotion.id)
    expect(next.nextCursor).toBeNull()
    expect([...page.items, ...next.items].every(row => row.promotion.vendorId === null)).toBe(true)
  })

  it('replaces unused policy and recipients atomically and keeps code immutable', async () => {
    const created = await create({ eligibility: { allowlistOnly: true } }, [buyer])
    const scoped = { ...platform, promoId: created.promotion.id }
    const changed = await db.transaction(tx => replacePromotion(tx, scoped, {
      definition: { ...definition(), valueBps: 2000, eligibility: { allowlistOnly: true } }, recipientUserIds: [otherBuyer],
    }))
    expect(changed.recipientUserIds).toEqual([otherBuyer])
    expect(changed.promotion.valueBps).toBe(2000)
    await expect(db.transaction(tx => replacePromotion(tx, scoped, { definition: definition('CHANGED'), recipientUserIds: [] })))
      .rejects.toMatchObject({ code: 'PROMOTION_CONFLICT' })
    expect((await getPromotion(db, scoped))?.recipientUserIds).toEqual([otherBuyer])
  })

  it('seals a composed policy once before any checkout and preserves activation as an independent control', async () => {
    const created = await create({ eligibility: { allowlistOnly: true } }, [buyer])
    const scoped = { ...platform, promoId: created.promotion.id }
    expect(created.sealedAt).toBeNull()
    const sealed = await db.transaction(tx => sealPromotionPolicy(tx, scoped))
    expect(sealed.sealedAt).toBeInstanceOf(Date)
    expect(sealed.uses).toBe(0)
    expect(await db.transaction(tx => sealPromotionPolicy(tx, scoped))).toEqual(sealed)
    await expect(db.transaction(tx => replacePromotion(tx, scoped, {
      definition: { ...definition(), valueBps: 2000, eligibility: { allowlistOnly: true } }, recipientUserIds: [otherBuyer],
    }))).rejects.toMatchObject({ code: 'PROMOTION_POLICY_LOCKED' })
    const disabled = await db.transaction(tx => setPromotionActive(tx, scoped, false))
    expect(disabled.promotion.active).toBe(false)
    expect(disabled.sealedAt).toEqual(sealed.sealedAt)
    expect(disabled.recipientUserIds).toEqual([buyer])
    expect(await getPromotion(db, scoped)).toEqual(disabled)
    expect((await listPromotions(db, platform, { limit: 1 })).items[0]).toEqual(disabled)
    await pushSchema(db)
    await pushPromotionLifecycleSchema(db)
    expect(await db.transaction(tx => sealPromotionPolicy(tx, scoped))).toEqual(disabled)
    expect((await create({ eligibility: { allowlistOnly: true } }, [buyer])).sealedAt).toEqual(sealed.sealedAt)
  })

  it('cannot seal another namespace or bypass an authentic transaction', async () => {
    const created = await create()
    await expect(db.transaction(tx => sealPromotionPolicy(tx, { ...vendor, promoId: created.promotion.id })))
      .rejects.toMatchObject({ code: 'PROMOTION_NOT_FOUND' })
    await expect(sealPromotionPolicy(db as unknown as PostgresTransaction<Schema>, { ...platform, promoId: created.promotion.id }))
      .rejects.toSatisfy(isTransactionCapabilityError)
    expect((await getPromotion(db, { ...platform, promoId: created.promotion.id }))?.sealedAt).toBeNull()
  })

  it('rejects a missing seal write and rolls back a surrounding campaign creation', async () => {
    await db.execute(sql`CREATE FUNCTION reject_promotion_seal() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.sealed_at IS NOT NULL THEN RETURN NULL; END IF; RETURN NEW; END $$`)
    await db.execute(sql`CREATE TRIGGER reject_promotion_seal BEFORE UPDATE ON promo
      FOR EACH ROW EXECUTE FUNCTION reject_promotion_seal()`)
    try {
      await expect(db.transaction(async tx => {
        const created = await createPromotion(tx, platform, { operationId: 'atomic-gift',
          definition: { ...definition(), eligibility: { allowlistOnly: true } }, recipientUserIds: [buyer] })
        return sealPromotionPolicy(tx, { ...platform, promoId: created.promotion.id })
      })).rejects.toMatchObject({ code: 'PROMOTION_INTEGRITY', message: 'PROMOTION_INTEGRITY' })
      expect(await db.select().from(promo)).toHaveLength(0)
      expect(await db.select().from(promoRecipient)).toHaveLength(0)
    } finally {
      await db.execute(sql`DROP TRIGGER reject_promotion_seal ON promo`)
      await db.execute(sql`DROP FUNCTION reject_promotion_seal()`)
    }
    const created = await create()
    expect((await db.transaction(tx => sealPromotionPolicy(tx, { ...platform, promoId: created.promotion.id }))).sealedAt).toBeInstanceOf(Date)
  })

  it('rejects malformed seal targets and preserves vendor isolation on repeated seals', async () => {
    const created = await create({}, [], vendor)
    const scoped = { ...vendor, promoId: created.promotion.id }
    const sealed = await db.transaction(tx => sealPromotionPolicy(tx, scoped))
    expect(await db.transaction(tx => sealPromotionPolicy(tx, scoped))).toEqual(sealed)
    for (const wrong of [platform, otherVendor]) {
      await expect(db.transaction(tx => sealPromotionPolicy(tx, { ...wrong, promoId: created.promotion.id })))
        .rejects.toMatchObject({ code: 'PROMOTION_NOT_FOUND' })
    }
    await expect(db.transaction(tx => sealPromotionPolicy(tx, { ...vendor, promoId: crypto.randomUUID() })))
      .rejects.toMatchObject({ code: 'PROMOTION_NOT_FOUND' })
    await expect(db.transaction(tx => sealPromotionPolicy(tx, { ...vendor, promoId: 'malformed' })))
      .rejects.toMatchObject({ code: 'PROMOTION_INVALID_INPUT' })
    expect(await getPromotion(db, scoped)).toEqual(sealed)
  })

  it('enforces stored recipients and cannot be authorized with a frontend allowlist flag', async () => {
    const created = await create({ eligibility: { allowlistOnly: true } }, [buyer])
    await checkout('foreign', otherBuyer)
    const injected = { ...reserveInput('foreign', otherBuyer), isAllowlisted: true }
    await expect(db.transaction(tx => reservePromotion(tx, reader, injected)))
      .rejects.toMatchObject({ code: 'PROMOTION_REJECTED', reason: 'not_on_allowlist' })
    expect((await counts(created.promotion.id)).global).toBe(0)
    expect(await db.select().from(promoReservation)).toHaveLength(0)
    await checkout()
    expect((await reserve()).discount.total).toBe(200n)
  })

  it('treats an empty recipient restriction as nobody and rejects ignored recipient lists', async () => {
    const created = await create({ eligibility: { allowlistOnly: true } })
    await checkout()
    await expect(reserve()).rejects.toMatchObject({ code: 'PROMOTION_REJECTED', reason: 'not_on_allowlist' })
    expect((await counts(created.promotion.id)).global).toBe(0)
    await expect(create({ code: 'OTHER' }, [buyer], platform, 'ignored-list')).rejects.toMatchObject({ code: 'PROMOTION_INVALID_INPUT' })
  })

  it('requires authenticated eligibility and actual source membership or first-purchase evidence', async () => {
    await create({ eligibility: { firstPurchaseOnly: true, membersOnly: true }, perUserCap: 1 })
    await checkout('guest', null)
    await expect(reserve('guest', null)).rejects.toMatchObject({ code: 'PROMOTION_REJECTED', reason: 'authentication_required' })
    await checkout()
    await expect(reserve()).rejects.toMatchObject({ code: 'PROMOTION_REJECTED', reason: 'not_member' })
    await db.update(checkoutSource).set({ member: true, first: false }).where(eq(checkoutSource.id, 'checkout-one'))
    await expect(reserve()).rejects.toMatchObject({ code: 'PROMOTION_REJECTED', reason: 'not_first_purchase' })
    await db.update(checkoutSource).set({ first: true }).where(eq(checkoutSource.id, 'checkout-one'))
    expect((await reserve()).discount.total).toBe(200n)
  })

  it('restricts vendor-funded benefits to that seller and preserves exact per-line allocation', async () => {
    await create({}, [], vendor)
    await checkout()
    const row = await db.transaction(tx => reservePromotion(tx, reader, { ...reserveInput(), vendorId: vendor.vendorId }))
    expect(row.discount.funder).toBe('vendor')
    expect(row.discount.total).toBe(100n)
    expect(row.discount.perLine.reduce((sum, line) => sum + line.amount, 0n)).toBe(row.discount.total)
    expect(row.discount.perLine.filter(line => line.lineId === 'line-b').every(line => line.amount === 0n)).toBe(true)
    expect((await db.select().from(promoReservationLine)).every(line => typeof line.amount === 'bigint')).toBe(true)
  })

  it('pins one checkout reservation and does not renew, reprice or increment it on replay', async () => {
    const created = await create()
    await checkout()
    const first = await reserve()
    await db.transaction(tx => setPromotionActive(tx, { ...platform, promoId: created.promotion.id }, false))
    await state('committed')
    expect(await reserve()).toEqual(first)
    expect((await counts(created.promotion.id)).global).toBe(1)
    expect((await counts(created.promotion.id)).users[0]?.uses).toBe(1)
    await expect(db.transaction(tx => reservePromotion(tx, reader, { ...reserveInput(), holdSeconds: 7200 })))
      .rejects.toMatchObject({ code: 'PROMOTION_CONFLICT' })
  })

  it('rejects changed cart identity and foreign checkout or reservation ownership', async () => {
    await create()
    await checkout()
    const row = await reserve()
    const foreignTarget = { ...target(row), userId: otherBuyer }
    expect(await getPromotionReservation(db, foreignTarget)).toBeNull()
    await expect(db.transaction(tx => releasePromotion(tx, reader, foreignTarget))).rejects.toMatchObject({ code: 'PROMOTION_NOT_FOUND' })
    await db.update(checkoutSource).set({ currency: 'EUR' }).where(eq(checkoutSource.id, row.checkoutId))
    await expect(reserve()).rejects.toMatchObject({ code: 'PROMOTION_CONFLICT' })
    await expect(reserve(row.checkoutId, otherBuyer)).rejects.toMatchObject({ code: 'PROMOTION_NOT_FOUND' })
  })

  it('locks policy after any promise, including a released promise, while activation remains independent', async () => {
    const created = await create()
    await checkout()
    const row = await reserve()
    const scoped = { ...platform, promoId: created.promotion.id }
    const replacement = { definition: { ...definition(), valueBps: 500 }, recipientUserIds: [] }
    await expect(db.transaction(tx => replacePromotion(tx, scoped, replacement))).rejects.toMatchObject({ code: 'PROMOTION_POLICY_LOCKED' })
    await db.transaction(tx => releasePromotion(tx, reader, target(row)))
    expect((await counts(created.promotion.id)).global).toBe(0)
    await expect(db.transaction(tx => replacePromotion(tx, scoped, replacement))).rejects.toMatchObject({ code: 'PROMOTION_POLICY_LOCKED' })
    expect((await db.transaction(tx => setPromotionActive(tx, scoped, false))).promotion.active).toBe(false)
  })

  it('commits only an unexpired source-committed promise and never releases uncertainty by age', async () => {
    const created = await create()
    await checkout()
    const row = await reserve()
    await expect(db.transaction(tx => commitPromotion(tx, reader, target(row)))).rejects.toMatchObject({ code: 'PROMOTION_INVALID_STATE' })
    await state('committed')
    const committed = await db.transaction(tx => commitPromotion(tx, reader, target(row)))
    expect(committed.state).toBe('committed')
    await db.execute(sql`UPDATE promo_reservation SET created_at = clock_timestamp() - interval '2 hours', expires_at = clock_timestamp() - interval '1 second' WHERE id = ${row.reservationId}::uuid`)
    await state('unknown')
    expect((await db.transaction(tx => reconcilePromotion(tx, reader, target(row)))).state).toBe('committed')
    await expect(db.transaction(tx => releasePromotion(tx, reader, target(row)))).rejects.toMatchObject({ code: 'PROMOTION_INVALID_STATE' })
    expect((await counts(created.promotion.id)).global).toBe(1)
  })

  it('rechecks first-purchase eligibility before committing but does not invalidate committed replays', async () => {
    await create({ eligibility: { firstPurchaseOnly: true }, perUserCap: 1 })
    await checkout()
    const row = await reserve()
    await db.update(checkoutSource).set({ state: 'committed', first: false }).where(eq(checkoutSource.id, row.checkoutId))
    await expect(db.transaction(tx => commitPromotion(tx, reader, target(row))))
      .rejects.toMatchObject({ code: 'PROMOTION_REJECTED', reason: 'not_first_purchase' })
    expect((await getPromotionReservation(db, target(row)))?.state).toBe('reserved')
    await db.update(checkoutSource).set({ first: true }).where(eq(checkoutSource.id, row.checkoutId))
    await db.transaction(tx => commitPromotion(tx, reader, target(row)))
    await db.update(checkoutSource).set({ first: false }).where(eq(checkoutSource.id, row.checkoutId))
    expect((await db.transaction(tx => commitPromotion(tx, reader, target(row)))).state).toBe('committed')
  })

  it('refuses expired uncommitted promises instead of renewing them during commitment', async () => {
    await create()
    await checkout()
    const row = await reserve()
    await db.execute(sql`UPDATE promo_reservation SET created_at = clock_timestamp() - interval '2 hours', expires_at = clock_timestamp() - interval '1 second'`)
    await state('committed')
    await expect(db.transaction(tx => commitPromotion(tx, reader, target(row)))).rejects.toMatchObject({ code: 'PROMOTION_INVALID_STATE' })
    expect((await getPromotionReservation(db, target(row)))?.state).toBe('reserved')
  })

  it('rejects an oversized canonical cart snapshot before reserving quota', async () => {
    const created = await create()
    await checkout()
    const tags = Array.from({ length: 256 }, (_, index) => `tag-${index}-${'x'.repeat(180)}`)
    const lines = Array.from({ length: 8 }, (_, index) => ({ lineId: `line-${index}`, unitPrice: '1', qty: 1, vendorId: vendor.vendorId, tags }))
    await db.update(checkoutSource).set({ lines }).where(eq(checkoutSource.id, 'checkout-one'))
    await expect(reserve()).rejects.toMatchObject({ code: 'PROMOTION_INVALID_INPUT', field: 'cart' })
    expect((await counts(created.promotion.id)).global).toBe(0)
  })

  it('rejects currency mismatches and preserves existing fixed and BOGO arithmetic', async () => {
    const fixed = await create({ kind: 'fixed', valueBps: undefined, valueAmount: 250n, currency: 'EUR' })
    await checkout()
    await expect(reserve()).rejects.toMatchObject({ code: 'PROMOTION_REJECTED', reason: 'currency_mismatch' })
    await db.transaction(tx => replacePromotion(tx, { ...platform, promoId: fixed.promotion.id }, {
      definition: { ...definition(), kind: 'fixed', valueBps: undefined, valueAmount: 250n, currency: 'USD' }, recipientUserIds: [],
    }))
    expect((await reserve()).discount.total).toBe(250n)
    await create({ code: 'BOGO', kind: 'bogo', valueBps: undefined, bogo: { buyQty: 1, getQty: 1 } }, [], platform, 'bogo')
    await checkout('bogo-checkout')
    const result = await db.transaction(tx => reservePromotion(tx, reader, { ...reserveInput('bogo-checkout'), code: 'BOGO' }))
    expect(result.discount.total).toBe(999n)
    expect(result.discount.perLine.find(line => line.lineId === 'line-b')?.amount).toBe(999n)
  })

  it('rejects zero-value discounts without recording a promise', async () => {
    const created = await create()
    await checkout()
    await db.update(checkoutSource).set({ lines: [{ lineId: 'free', unitPrice: '0', qty: 1, vendorId: null }] }).where(eq(checkoutSource.id, 'checkout-one'))
    await expect(reserve()).rejects.toMatchObject({ code: 'PROMOTION_REJECTED', reason: 'no_discount' })
    expect((await counts(created.promotion.id)).global).toBe(0)
    expect(await db.select().from(promoReservation)).toHaveLength(0)
  })

  it('consumes paid reservations exactly once without charging another quota unit', async () => {
    const created = await create()
    await checkout()
    const row = await reserve()
    await state('committed')
    await db.transaction(tx => commitPromotion(tx, reader, target(row)))
    await state('paid')
    const paid = await db.transaction(tx => reconcilePromotion(tx, reader, target(row)))
    expect(paid.state).toBe('consumed')
    expect(await db.transaction(tx => reconcilePromotion(tx, reader, target(row)))).toEqual(paid)
    await expect(db.transaction(tx => releasePromotion(tx, reader, target(row)))).rejects.toMatchObject({ code: 'PROMOTION_INVALID_STATE' })
    expect((await counts(created.promotion.id)).global).toBe(1)
  })

  it('releases definitive cancellation once and permits another use within the original caps', async () => {
    const created = await create({ maxUses: 1, perUserCap: 1 })
    await checkout()
    const row = await reserve()
    await state('committed')
    await db.transaction(tx => commitPromotion(tx, reader, target(row)))
    await state('cancelled')
    const released = await db.transaction(tx => reconcilePromotion(tx, reader, target(row)))
    expect(released.state).toBe('released')
    expect(await db.transaction(tx => releasePromotion(tx, reader, target(row)))).toEqual(released)
    expect((await counts(created.promotion.id)).global).toBe(0)
    expect((await counts(created.promotion.id)).users[0]?.uses).toBe(0)
    await checkout('replacement')
    expect((await reserve('replacement')).state).toBe('reserved')
  })

  it('does not invent or decrement a user counter when the promotion has no per-user cap', async () => {
    const created = await create({ perUserCap: undefined })
    await checkout()
    const row = await reserve()
    expect((await counts(created.promotion.id)).users).toHaveLength(0)
    await db.transaction(tx => releasePromotion(tx, reader, target(row)))
    expect((await counts(created.promotion.id)).global).toBe(0)
    expect((await counts(created.promotion.id)).users).toHaveLength(0)
  })

  it('refuses quota underflow and rolls back release state instead of flooring corrupt usage', async () => {
    const created = await create()
    await checkout()
    const row = await reserve()
    await db.update(promo).set({ uses: 0 }).where(eq(promo.id, created.promotion.id))
    await expect(db.transaction(tx => releasePromotion(tx, reader, target(row)))).rejects.toMatchObject({ code: 'PROMOTION_INTEGRITY' })
    expect((await getPromotionReservation(db, target(row)))?.state).toBe('reserved')
    expect((await counts(created.promotion.id)).users[0]?.uses).toBe(1)
  })

  it('bounds quota for different checkouts and does not leave a partial claim when an outer caller catches failure', async () => {
    const created = await create({ maxUses: 1, perUserCap: 2 })
    await checkout()
    await checkout('second', otherBuyer)
    await reserve()
    await expect(db.transaction(async tx => {
      await expect(reservePromotion(tx, reader, reserveInput('second', otherBuyer)))
        .rejects.toMatchObject({ code: 'PROMOTION_REJECTED', reason: 'quota_exhausted' })
      expect(await tx.select().from(promoReservation)).toHaveLength(1)
      await tx.update(checkoutSource).set({ member: true }).where(eq(checkoutSource.id, 'second'))
    })).rejects.toMatchObject({ code: 'PROMOTION_REJECTED', reason: 'quota_exhausted' })
    expect((await counts(created.promotion.id)).global).toBe(1)
    expect((await counts(created.promotion.id)).users.some(row => row.userId === otherBuyer)).toBe(false)
    expect((await db.select().from(checkoutSource).where(eq(checkoutSource.id, 'second')))[0]?.member).toBe(false)
  })

  it('rolls back all reservation and quota writes after an allocation persistence failure', async () => {
    const created = await create()
    await checkout()
    await db.execute(sql`CREATE FUNCTION reject_promotion_line() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'private fixture detail'; END $$`)
    await db.execute(sql`CREATE TRIGGER reject_promotion_line BEFORE INSERT ON promo_reservation_line FOR EACH ROW EXECUTE FUNCTION reject_promotion_line()`)
    try {
      await expect(db.transaction(tx => reservePromotion(tx, reader, reserveInput())))
        .rejects.toMatchObject({ code: 'PROMOTION_INTEGRITY', message: 'PROMOTION_INTEGRITY' })
      expect(await db.select().from(promoReservation)).toHaveLength(0)
      expect(await db.select().from(promoReservationLine)).toHaveLength(0)
      expect((await counts(created.promotion.id)).global).toBe(0)
      expect((await counts(created.promotion.id)).users).toHaveLength(0)
    } finally {
      await db.execute(sql`DROP TRIGGER reject_promotion_line ON promo_reservation_line`)
      await db.execute(sql`DROP FUNCTION reject_promotion_line()`)
    }
  })

  it('keeps the legacy quota operation for old rows but rejects managed bypass attempts', async () => {
    const managed = await create()
    await expect(db.transaction(tx => recordRedemption(tx, managed.promotion.id, buyer))).rejects.toMatchObject({ code: 'PROMO_VALIDATION' })
    expect((await counts(managed.promotion.id)).global).toBe(0)
    const [legacy] = await db.insert(promo).values({ code: 'LEGACY', kind: 'percentage', valueBps: 1000,
      scope: { kind: 'all' }, eligibility: {}, funder: 'platform', maxUses: 1, active: true }).returning()
    await db.transaction(tx => recordRedemption(tx, legacy!.id, buyer))
    expect((await counts(legacy!.id)).global).toBe(1)
  })

  it('lists only expired uncommitted reservations and uses source evidence before expiry release', async () => {
    await create({ perUserCap: 3 })
    await checkout()
    await checkout('second')
    const a = await reserve()
    const b = await reserve('second')
    await state('committed', 'second')
    await db.transaction(tx => commitPromotion(tx, reader, target(b)))
    await db.execute(sql`UPDATE promo_reservation SET created_at = clock_timestamp() - interval '2 hours', expires_at = clock_timestamp() - interval '1 second'`)
    const page = await listExpiredPromotionReservations(db, { limit: 1 })
    expect(page.items).toEqual([target(a)])
    expect(page.nextCursor).toBeNull()
    expect((await db.transaction(tx => reconcilePromotion(tx, reader, target(a)))).state).toBe('released')
    expect((await getPromotionReservation(db, target(b)))?.state).toBe('committed')
  })

  it('preserves original identity, recipients and counters through repeated migrations', async () => {
    const created = await create({ eligibility: { allowlistOnly: true } }, [buyer])
    await checkout()
    const reserved = await reserve()
    await pushSchema(db)
    await pushPromotionLifecycleSchema(db)
    await pushPromotionLifecycleSchema(db)
    expect(await getPromotionReservation(db, target(reserved))).toEqual(reserved)
    expect((await getPromotion(db, { ...platform, promoId: created.promotion.id }))?.recipientUserIds).toEqual([buyer])
    expect((await counts(created.promotion.id)).global).toBe(1)
    expect(await db.select().from(promoRecipient)).toHaveLength(1)
  })

  it('rejects sparse recipient or scope arrays before any database effect', async () => {
    await expect(create({ eligibility: { allowlistOnly: true } }, new Array<string>(1)))
      .rejects.toMatchObject({ code: 'PROMOTION_INVALID_INPUT', field: 'recipientUserIds' })
    await expect(create({ scope: { kind: 'products', ids: new Array<string>(1) } }))
      .rejects.toMatchObject({ code: 'PROMOTION_INVALID_INPUT', field: 'scope.ids' })
    expect(await db.select().from(promo)).toHaveLength(0)
  })

  it('copies caller-owned definition and lists before waiting for writes', async () => {
    const input = { operationId: 'copied', definition: { ...definition(), eligibility: { allowlistOnly: true } }, recipientUserIds: [buyer] }
    const result = await db.transaction(async tx => {
      const pending = createPromotion(tx, platform, input)
      input.definition.valueBps = 9999
      input.recipientUserIds[0] = otherBuyer
      return pending
    })
    expect(result.promotion.valueBps).toBe(1000)
    expect(result.recipientUserIds).toEqual([buyer])
  })

  it.each([
    { kind: 'unknown' }, { valueBps: 1.5 }, { valueBps: NaN }, { valueAmount: -1n },
    { startsAt: new Date(NaN) }, { eligibility: { firstPurchaseOnly: true }, perUserCap: 2 },
    { maxUses: 2_147_483_648 }, { code: 'lowercase' },
  ])('rejects malformed definition without partial storage: %o', async patch => {
    await expect(create(patch as Partial<PromotionDefinition>)).rejects.toMatchObject({ code: 'PROMOTION_INVALID_INPUT' })
    expect(await db.select().from(promo)).toHaveLength(0)
  })

  it('enforces actual transaction capability and precise structural errors', async () => {
    await expect(createPromotion(db as unknown as PostgresTransaction<Schema>, platform, { operationId: 'wrong-handle', definition: definition(), recipientUserIds: [] }))
      .rejects.toSatisfy(isTransactionCapabilityError)
    const error = new PromotionLifecycleError('PROMOTION_INVALID_INPUT', 'definition')
    expect(isPromotionLifecycleError(error)).toBe(true)
    expect(isPromotionLifecycleError({ name: error.name, code: error.code, httpStatus: error.httpStatus, message: error.message })).toBe(true)
    expect(isPromotionLifecycleError({ name: error.name, code: 'UNKNOWN', httpStatus: 422, message: '' })).toBe(false)
    expect(isPromotionLifecycleError(null)).toBe(false)
  })
})
