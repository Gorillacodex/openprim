import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { drizzle } from 'drizzle-orm/node-postgres'
import { and, eq, inArray, ne, sql } from 'drizzle-orm'
import { jsonb, pgTable, text } from 'drizzle-orm/pg-core'
import { withTransactionIdentity } from '@platform-modules/db'
import { pushSchema, recordRedemption } from '@platform-modules/commerce-promotions'
import { createPromotion, getPromotion, replacePromotion, setPromotionActive, sealPromotionPolicy,
  reservePromotion, commitPromotion, releasePromotion, reconcilePromotion,
  getPromotionReservation, pushPromotionLifecycleSchema, promotionLifecycleSchema } from '@platform-modules/commerce-promotions/lifecycle'
import { startNativeProofDatabase } from '../../../tools/native-financial-proof-db.mjs'

const buyer = pgTable('promotion_proof_buyer', { id: text('id').primaryKey() })
const checkout = pgTable('promotion_proof_checkout', {
  id: text('id').primaryKey(), userId: text('user_id').notNull(), state: text('state').notNull(),
  currency: text('currency').notNull(), lines: jsonb('lines').notNull(),
})
const schema = { ...promotionLifecycleSchema, buyer, checkout }
const owner = { vendorId: null }
const harness = await startNativeProofDatabase(schema, async db => {
  await pushSchema(db)
  await db.execute(sql`INSERT INTO promo(code,kind,value_bps,scope,eligibility,funder,active,max_uses,uses)
    VALUES ('LEGACY','percentage',1000,'{"kind":"all"}','{}','platform',true,10,2)`)
  // This private fixture reproduces an older populated schema before the new metadata existed.
  // The actual upgrade must preserve the legacy code, ID and quota rather than require a fresh DB.
  await db.execute(sql`ALTER TABLE promo DROP COLUMN operation_id, DROP COLUMN creation_hash, DROP COLUMN sealed_at`)
  await pushPromotionLifecycleSchema(db)
  await db.execute(sql`CREATE TABLE promotion_proof_buyer (id text PRIMARY KEY)`)
  await db.execute(sql`CREATE TABLE promotion_proof_checkout (
    id text PRIMARY KEY, user_id text NOT NULL REFERENCES promotion_proof_buyer(id),
    state text NOT NULL, currency text NOT NULL, lines jsonb NOT NULL
  )`)
})
const { db, pool } = harness
let observedInterleavings = 0
const reader = {
  async readCheckout(tx, checkoutId) {
    const [anchor] = await tx.select({ userId: checkout.userId }).from(checkout).where(eq(checkout.id, checkoutId))
    if (!anchor) return null
    const [party] = await tx.select().from(buyer).where(eq(buyer.id, anchor.userId)).for('update')
    assert.ok(party)
    const [row] = await tx.select().from(checkout).where(and(eq(checkout.id, checkoutId), eq(checkout.userId, party.id))).for('update')
    if (!row) return null
    const prior = await tx.select({ id: checkout.id }).from(checkout).where(and(
      eq(checkout.userId, party.id), ne(checkout.id, checkoutId), inArray(checkout.state, ['committed', 'paid']),
    )).limit(1)
    return { checkoutId: row.id, userId: row.userId, state: row.state, isFirstPurchase: prior.length === 0, isMember: false,
      cart: { currency: row.currency, lines: row.lines.map(line => ({ ...line, unitPrice: BigInt(line.unitPrice) })) } }
  },
}
function definition(code, patch = {}) {
  return { code, kind: 'percentage', valueBps: 1000, scope: { kind: 'all' }, eligibility: {}, active: true, maxUses: 20, perUserCap: 4, ...patch }
}
const createInput = (code, patch = {}, recipients = []) => ({ operationId: `create-${code}`, definition: definition(code, patch), recipientUserIds: recipients })
const reserveInput = (code, checkoutId, userId) => ({ code, checkoutId, userId, vendorId: null, holdSeconds: 3600 })
const target = row => ({ reservationId: row.reservationId, checkoutId: row.checkoutId, userId: row.userId })
async function source(id, userId) {
  await db.insert(buyer).values({ id: userId }).onConflictDoNothing()
  await db.insert(checkout).values({ id, userId, state: 'draft', currency: 'USD',
    lines: [{ lineId: `${id}-a`, unitPrice: '1001', qty: 1, vendorId: 'seller-a' },
      { lineId: `${id}-b`, unitPrice: '999', qty: 1, vendorId: 'seller-b' }] })
}
async function commitSource(database, reservation) {
  return database.transaction(async tx => {
    const facts = await reader.readCheckout(tx, reservation.checkoutId)
    assert.equal(facts.userId, reservation.userId)
    await tx.update(checkout).set({ state: 'committed' }).where(and(eq(checkout.id, facts.checkoutId), eq(checkout.userId, facts.userId)))
    return commitPromotion(tx, reader, target(reservation))
  })
}
async function resolveSource(database, reservation, state) {
  return database.transaction(async tx => {
    const facts = await reader.readCheckout(tx, reservation.checkoutId)
    assert.equal(facts.userId, reservation.userId)
    await tx.update(checkout).set({ state }).where(and(eq(checkout.id, facts.checkoutId), eq(checkout.userId, facts.userId)))
    return reconcilePromotion(tx, reader, target(reservation))
  })
}
async function waitBlocked(pids, blocker) {
  const deadline = performance.now() + 5000
  while (performance.now() < deadline) {
    const result = await pool.query(`WITH RECURSIVE waits(root,pid) AS (
      SELECT unnest($1::int[]), unnest($1::int[]) UNION SELECT root,unnest(pg_blocking_pids(pid)) FROM waits
    ) SELECT count(DISTINCT root)::int AS count FROM waits WHERE pid=$2`, [pids, blocker])
    if (result.rows[0].count === pids.length) return
    await delay(10)
  }
  throw new Error('Expected real promotion/source lock waits on distinct PostgreSQL connections')
}
async function contend(lock, parameters, operations, mutate) {
  const clients = [], outcomes = []
  let blocker, open = false
  try {
    blocker = await pool.connect(); clients.push(blocker)
    await blocker.query('BEGIN'); open = true
    await blocker.query(lock, parameters)
    if (mutate) await mutate(blocker)
    const blockerPid = (await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
    const pids = []
    for (const operation of operations) {
      const client = await pool.connect(); clients.push(client)
      pids.push((await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid)
      const database = withTransactionIdentity(drizzle(client, { schema }))
      outcomes.push(operation(database).then(value => ({ ok: true, value }), error => ({ ok: false, error })))
    }
    assert.equal(new Set([blockerPid, ...pids]).size, operations.length + 1)
    await waitBlocked(pids, blockerPid)
    await blocker.query('COMMIT'); open = false
    const results = await Promise.all(outcomes)
    observedInterleavings++
    return results
  } finally {
    if (open) await blocker.query('ROLLBACK')
    await Promise.allSettled(outcomes)
    for (const client of clients) client.release()
  }
}
const promoLock = 'SELECT id FROM promo WHERE id=$1 FOR UPDATE'
const buyerLock = 'SELECT id FROM promotion_proof_buyer WHERE id=$1 FOR UPDATE'

try {
  const duplicateInput = createInput('DUPLICATE')
  const created = await db.transaction(tx => createPromotion(tx, owner, duplicateInput))
  {
    const outcomes = await contend(promoLock, [created.promotion.id], [
      q => q.transaction(tx => createPromotion(tx, owner, duplicateInput)),
      q => q.transaction(tx => createPromotion(tx, owner, duplicateInput)),
    ])
    assert.ok(outcomes.every(result => result.ok))
    assert.equal(outcomes[0].value.promotion.id, created.promotion.id)
    assert.deepEqual(outcomes[0].value, outcomes[1].value)
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM promo WHERE operation_id=$1', [duplicateInput.operationId])).rows[0].n, 1)
  }
  {
    const issued = await db.transaction(tx => createPromotion(tx, owner,
      createInput('SEALED', { eligibility: { allowlistOnly: true } }, ['sealed-recipient'])))
    const scoped = { ...owner, promoId: issued.promotion.id }
    const outcomes = await contend(promoLock, [issued.promotion.id], [
      q => q.transaction(tx => sealPromotionPolicy(tx, scoped)),
      q => q.transaction(tx => sealPromotionPolicy(tx, scoped)),
    ])
    assert.ok(outcomes.every(result => result.ok), outcomes.find(result => !result.ok)?.error)
    assert.deepEqual(outcomes[0].value, outcomes[1].value)
    const sealed = outcomes[0].value
    assert.ok(sealed.sealedAt instanceof Date)
    assert.deepEqual(sealed.recipientUserIds, ['sealed-recipient'])
    await pushSchema(db)
    await pushPromotionLifecycleSchema(db)
    assert.deepEqual(await db.transaction(tx => sealPromotionPolicy(tx, scoped)), sealed)
    await assert.rejects(db.transaction(tx => replacePromotion(tx, scoped, {
      definition: definition('SEALED', { valueBps: 2000 }), recipientUserIds: [],
    })), error => error.code === 'PROMOTION_POLICY_LOCKED')
    const disabled = await db.transaction(tx => setPromotionActive(tx, scoped, false))
    assert.equal(disabled.promotion.active, false)
    assert.deepEqual(disabled.sealedAt, sealed.sealedAt)
  }
  {
    const issued = await db.transaction(tx => createPromotion(tx, owner,
      createInput('SEALRACE', { eligibility: { allowlistOnly: true } }, ['original-recipient'])))
    const scoped = { ...owner, promoId: issued.promotion.id }
    const outcomes = await contend(promoLock, [issued.promotion.id], [
      q => q.transaction(tx => sealPromotionPolicy(tx, scoped)),
      q => q.transaction(tx => replacePromotion(tx, scoped, {
        definition: definition('SEALRACE', { valueBps: 2000, eligibility: { allowlistOnly: true } }),
        recipientUserIds: ['edited-recipient'],
      })),
    ])
    assert.equal(outcomes[0].ok, true, outcomes[0].error)
    const sealed = outcomes[0].value
    assert.ok(sealed.sealedAt instanceof Date)
    if (outcomes[1].ok) {
      assert.equal(sealed.promotion.valueBps, 2000)
      assert.deepEqual(sealed.recipientUserIds, ['edited-recipient'])
    } else {
      assert.equal(outcomes[1].error.code, 'PROMOTION_POLICY_LOCKED')
      assert.equal(sealed.promotion.valueBps, 1000)
      assert.deepEqual(sealed.recipientUserIds, ['original-recipient'])
    }
    assert.deepEqual(await getPromotion(db, scoped), sealed)
    assert.equal(sealed.uses, 0)
  }
  let duplicate
  {
    await source('duplicate-checkout', 'duplicate-buyer')
    const input = reserveInput('DUPLICATE', 'duplicate-checkout', 'duplicate-buyer')
    const outcomes = await contend(buyerLock, ['duplicate-buyer'], [
      q => q.transaction(tx => reservePromotion(tx, reader, input)), q => q.transaction(tx => reservePromotion(tx, reader, input)),
    ])
    assert.ok(outcomes.every(result => result.ok))
    assert.deepEqual(outcomes[0].value, outcomes[1].value)
    duplicate = outcomes[0].value
    assert.equal(duplicate.discount.total, 200n)
    assert.equal(duplicate.discount.perLine.reduce((sum, line) => sum + line.amount, 0n), 200n)
    assert.equal((await getPromotion(db, { ...owner, promoId: created.promotion.id })).uses, 1)
  }
  {
    const last = await db.transaction(tx => createPromotion(tx, owner, createInput('LAST', { maxUses: 1 })))
    await source('last-a', 'last-buyer-a'); await source('last-b', 'last-buyer-b')
    const outcomes = await contend(promoLock, [last.promotion.id], [
      q => q.transaction(tx => reservePromotion(tx, reader, reserveInput('LAST', 'last-a', 'last-buyer-a'))),
      q => q.transaction(tx => reservePromotion(tx, reader, reserveInput('LAST', 'last-b', 'last-buyer-b'))),
    ])
    assert.equal(outcomes.filter(result => result.ok).length, 1)
    assert.equal(outcomes.find(result => !result.ok).error.reason, 'quota_exhausted')
    assert.equal((await getPromotion(db, { ...owner, promoId: last.promotion.id })).uses, 1)
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM promo_reservation WHERE promo_id=$1', [last.promotion.id])).rows[0].n, 1)
  }
  {
    const capped = await db.transaction(tx => createPromotion(tx, owner, createInput('PERUSER', { perUserCap: 1 })))
    await source('user-a', 'capped-buyer'); await source('user-b', 'capped-buyer')
    const outcomes = await contend(buyerLock, ['capped-buyer'], [
      q => q.transaction(tx => reservePromotion(tx, reader, reserveInput('PERUSER', 'user-a', 'capped-buyer'))),
      q => q.transaction(tx => reservePromotion(tx, reader, reserveInput('PERUSER', 'user-b', 'capped-buyer'))),
    ])
    assert.equal(outcomes.filter(result => result.ok).length, 1)
    assert.equal(outcomes.find(result => !result.ok).error.reason, 'per_user')
    assert.equal((await getPromotion(db, { ...owner, promoId: capped.promotion.id })).uses, 1)
    assert.equal((await pool.query('SELECT uses FROM promo_user_usage WHERE promo_id=$1', [capped.promotion.id])).rows[0].uses, 1)
  }
  {
    const guarded = await db.transaction(tx => createPromotion(tx, owner, createInput('GUARDED')))
    await source('guarded', 'guarded-buyer')
    const outcomes = await contend(promoLock, [guarded.promotion.id], [
      q => q.transaction(tx => recordRedemption(tx, guarded.promotion.id, 'guarded-buyer')),
      q => q.transaction(tx => reservePromotion(tx, reader, reserveInput('GUARDED', 'guarded', 'guarded-buyer'))),
    ])
    assert.equal(outcomes[0].ok, false)
    assert.equal(outcomes[0].error.code, 'PROMO_VALIDATION')
    assert.equal(outcomes[1].ok, true)
    assert.equal((await getPromotion(db, { ...owner, promoId: guarded.promotion.id })).uses, 1)
  }
  {
    const inactive = await db.transaction(tx => createPromotion(tx, owner, createInput('INACTIVE')))
    await source('inactive', 'inactive-buyer')
    const outcomes = await contend(promoLock, [inactive.promotion.id], [
      q => q.transaction(tx => reservePromotion(tx, reader, reserveInput('INACTIVE', 'inactive', 'inactive-buyer'))),
    ], q => q.query('UPDATE promo SET active=false WHERE id=$1', [inactive.promotion.id]))
    assert.equal(outcomes[0].ok, false)
    assert.equal(outcomes[0].error.reason, 'inactive')
    assert.equal((await getPromotion(db, { ...owner, promoId: inactive.promotion.id })).uses, 0)
  }
  {
    const firstA = await db.transaction(tx => createPromotion(tx, owner, createInput('FIRSTA', { eligibility: { firstPurchaseOnly: true }, perUserCap: 1 })))
    await db.transaction(tx => createPromotion(tx, owner, createInput('FIRSTB', { eligibility: { firstPurchaseOnly: true }, perUserCap: 1 })))
    await source('first-a', 'first-buyer'); await source('first-b', 'first-buyer')
    const a = await db.transaction(tx => reservePromotion(tx, reader, reserveInput('FIRSTA', 'first-a', 'first-buyer')))
    const b = await db.transaction(tx => reservePromotion(tx, reader, reserveInput('FIRSTB', 'first-b', 'first-buyer')))
    const outcomes = await contend(buyerLock, ['first-buyer'], [q => commitSource(q, a), q => commitSource(q, b)])
    assert.equal(outcomes.filter(result => result.ok).length, 1)
    assert.equal(outcomes.find(result => !result.ok).error.reason, 'not_first_purchase')
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM promotion_proof_checkout WHERE user_id=$1 AND state='committed'", ['first-buyer'])).rows[0].n, 1)
    await assert.rejects(db.transaction(tx => replacePromotion(tx, { ...owner, promoId: firstA.promotion.id }, { definition: definition('FIRSTA'), recipientUserIds: [] })), error => error.code === 'PROMOTION_POLICY_LOCKED')
  }
  {
    await commitSource(db, duplicate)
    const outcomes = await contend(buyerLock, [duplicate.userId], [
      q => q.transaction(tx => releasePromotion(tx, reader, target(duplicate))),
      q => q.transaction(tx => reconcilePromotion(tx, reader, target(duplicate))),
    ])
    assert.equal(outcomes[0].ok, false)
    assert.equal(outcomes[0].error.code, 'PROMOTION_INVALID_STATE')
    assert.equal(outcomes[1].ok, true)
    assert.equal(outcomes[1].value.state, 'committed')
    await resolveSource(db, duplicate, 'unknown')
    await pool.query("UPDATE promo_reservation SET created_at=clock_timestamp()-interval '2 hours', expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [duplicate.reservationId])
    assert.equal((await db.transaction(tx => reconcilePromotion(tx, reader, target(duplicate)))).state, 'committed')
    assert.equal((await getPromotion(db, { ...owner, promoId: created.promotion.id })).uses, 1)
    assert.equal((await resolveSource(db, duplicate, 'paid')).state, 'consumed')
    assert.equal((await db.transaction(tx => reconcilePromotion(tx, reader, target(duplicate)))).state, 'consumed')
    assert.equal((await getPromotion(db, { ...owner, promoId: created.promotion.id })).uses, 1)
  }
  {
    const campaign = await db.transaction(tx => createPromotion(tx, owner, createInput('CANCEL', { perUserCap: undefined })))
    await source('cancel', 'cancel-buyer')
    const row = await db.transaction(tx => reservePromotion(tx, reader, reserveInput('CANCEL', 'cancel', 'cancel-buyer')))
    await commitSource(db, row)
    assert.equal((await resolveSource(db, row, 'cancelled')).state, 'released')
    assert.equal((await db.transaction(tx => releasePromotion(tx, reader, target(row)))).state, 'released')
    assert.equal((await getPromotion(db, { ...owner, promoId: campaign.promotion.id })).uses, 0)
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM promo_user_usage WHERE promo_id=$1', [campaign.promotion.id])).rows[0].n, 0)
    assert.equal(await getPromotionReservation(db, { ...target(row), userId: 'not-owner' }), null)
  }
  {
    const restricted = await db.transaction(tx => createPromotion(tx, owner, createInput('PRIVATE', { eligibility: { allowlistOnly: true } }, ['recipient'])))
    await source('private', 'not-recipient')
    await assert.rejects(db.transaction(tx => reservePromotion(tx, reader, { ...reserveInput('PRIVATE', 'private', 'not-recipient'), isAllowlisted: true })), error => error.reason === 'not_on_allowlist')
    assert.equal((await getPromotion(db, { ...owner, promoId: restricted.promotion.id })).uses, 0)
    await db.transaction(tx => setPromotionActive(tx, { ...owner, promoId: restricted.promotion.id }, false))
  }
  await pushSchema(db)
  await pushPromotionLifecycleSchema(db)
  const legacy = (await pool.query("SELECT id,uses,operation_id,sealed_at FROM promo WHERE code='LEGACY'")).rows[0]
  assert.equal(legacy.uses, 2)
  assert.equal(legacy.operation_id, null)
  assert.equal(legacy.sealed_at, null)
  await db.transaction(tx => recordRedemption(tx, legacy.id, 'legacy-buyer'))
  assert.equal((await pool.query('SELECT uses FROM promo WHERE id=$1', [legacy.id])).rows[0].uses, 3)
  assert.equal(observedInterleavings, 10)
  console.log('SMOKE PASS: promotions/lifecycle public entrypoints, ten observed PostgreSQL creation/quota/source/policy-seal interleavings, recipient privacy, first-purchase commitment, uncertainty retention and preserved legacy quotas')
} finally { await harness.stop() }
