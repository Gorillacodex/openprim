import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { drizzle } from 'drizzle-orm/node-postgres'
import { and, eq, ne, sql } from 'drizzle-orm'
import { withTransactionIdentity } from '@platform-modules/db'
import { issueReferralWelcome, getReferralWelcome, reviewReferralWelcome, pushWelcomeSchema } from '@platform-modules/affiliate/welcome'
import { _resetVelocityMap } from '@platform-modules/affiliate/security'
import { createProgramLink, recordProgramClick } from '@platform-modules/affiliate/programs'
import { resetAdaptersForTest, resetFraudAdapterRegistrationForTest } from '@platform-modules/affiliate/fraud'
import { getPromotion, replacePromotion, reservePromotion, commitPromotion, reconcilePromotion, getPromotionReservation } from '@platform-modules/commerce-promotions/lifecycle'
import { startNativeProofDatabase } from '../../../tools/native-financial-proof-db.mjs'
import { addUser, addPurchase, users, purchases, paymentReceipts, rows } from './conversion-proof-source.mjs'
import { schema, prepareWelcome, register, deps, policy } from './welcome-proof-source.mjs'

_resetVelocityMap()
resetAdaptersForTest()
resetFraudAdapterRegistrationForTest()
const harness = await startNativeProofDatabase(schema, prepareWelcome)
const { db, pool } = harness
let interleavings = 0
const issue = (database, subject, config = policy()) => database.transaction(tx => issueReferralWelcome(tx, deps, { userId: subject }, { userId: subject, policy: config }))
const review = (database, admin, grant, operationId, action = 'retry', reason = 'Verified original registration') => database.transaction(tx => reviewReferralWelcome(tx, deps, admin, { grantId: grant.id, operationId, action, reason }))
async function waitBlocked(pids, blocker) {
  const deadline = performance.now() + 5000
  while (performance.now() < deadline) {
    const result = await pool.query(`WITH RECURSIVE waits(root,pid) AS (
      SELECT unnest($1::int[]),unnest($1::int[]) UNION SELECT root,unnest(pg_blocking_pids(pid)) FROM waits
    ) SELECT count(DISTINCT root)::integer AS count FROM waits WHERE pid=$2`, [pids, blocker])
    if (result.rows[0].count === pids.length) return
    await delay(10)
  }
  throw new Error('Required welcome source-lock contention was not observed on distinct PostgreSQL connections')
}
async function contend(subject, operations) {
  const clients = [], outcomes = []
  let blocker, open = false
  try {
    blocker = await pool.connect(); clients.push(blocker)
    await blocker.query('BEGIN'); open = true
    await blocker.query('SELECT id FROM conversion_proof_user WHERE id=$1 FOR UPDATE', [subject])
    const blockerPid = (await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
    const pids = []
    for (const operation of operations) {
      const client = await pool.connect(); clients.push(client)
      pids.push((await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid)
      outcomes.push(operation(withTransactionIdentity(drizzle(client, { schema }))).then(value => ({ ok: true, value }), error => ({ ok: false, error })))
    }
    assert.equal(new Set([blockerPid, ...pids]).size, operations.length + 1)
    await waitBlocked(pids, blockerPid)
    await blocker.query('COMMIT'); open = false
    const results = await Promise.all(outcomes)
    interleavings++
    return results
  } finally {
    if (open) await blocker.query('ROLLBACK')
    await Promise.allSettled(outcomes)
    for (const client of clients) client.release()
  }
}
const redemptionSource = {
  async readCheckout(tx, checkoutId) {
    const [identity] = await tx.select({ userId: purchases.buyerUserId }).from(purchases).where(eq(purchases.id, checkoutId))
    if (!identity) return null
    await tx.select().from(users).where(eq(users.id, identity.userId)).for('update')
    const [purchase] = await tx.select().from(purchases).where(and(eq(purchases.id, checkoutId), eq(purchases.buyerUserId, identity.userId))).for('update')
    if (!purchase) return null
    const subtotal = purchase.lines.reduce((sum, line) => sum + BigInt(line.netMinor), 0n)
    const saved = rows(await tx.execute(sql`SELECT reservation_id FROM welcome_proof_checkout_promo WHERE checkout_id=${checkoutId}`))[0]
    const reservation = saved ? await getPromotionReservation(tx, { checkoutId, userId: identity.userId, reservationId: saved.reservation_id }) : null
    if (saved) assert.ok(reservation)
    const [payment] = await tx.select().from(paymentReceipts).where(eq(paymentReceipts.checkoutId, checkoutId))
    if (purchase.state === 'paid') {
      assert.ok(payment && reservation)
      assert.equal(payment.paidMinor, subtotal - reservation.discount.total)
      assert.equal(payment.currency, purchase.currency)
    }
    const [prior] = await tx.select({ id: purchases.id }).from(purchases).innerJoin(paymentReceipts, eq(paymentReceipts.checkoutId, purchases.id))
      .where(and(eq(purchases.buyerUserId, identity.userId), ne(purchases.id, checkoutId))).limit(1)
    return { checkoutId, userId: purchase.buyerUserId, state: purchase.state, isFirstPurchase: !prior, isMember: false,
      cart: { currency: purchase.currency, lines: purchase.lines.map(line => ({ lineId: line.lineId, unitPrice: BigInt(line.netMinor), qty: 1,
        vendorId: line.vendorId, productId: line.productId })) } }
  },
}
try {
  const referrer = await addUser(db), admin = { userId: await addUser(db), isAdmin: true }, seller = await addUser(db)
  let primary
  {
    const source = await register(db, referrer)
    const outcomes = await contend(source.userId, [q => issue(q, source.userId), q => issue(q, source.userId)])
    assert.ok(outcomes.every(result => result.ok), outcomes.find(result => !result.ok)?.error)
    assert.deepEqual(outcomes[0].value, outcomes[1].value)
    primary = outcomes[0].value
    assert.equal(primary.bindingState, 'accepted'); assert.equal(primary.incentiveState, 'issued')
    assert.equal(primary.amountMinor, 400n)
    const campaign = await getPromotion(db, { vendorId: null, promoId: primary.promotionId })
    assert.deepEqual(campaign.recipientUserIds, [source.userId]); assert.ok(campaign.sealedAt instanceof Date)
    assert.equal(campaign.promotion.valueAmount, 400n)
    assert.equal((await pool.query('SELECT count(*)::integer AS n FROM affiliate_welcome_grant WHERE user_id=$1', [source.userId])).rows[0].n, 1)
    assert.equal((await pool.query('SELECT count(*)::integer AS n FROM referrals WHERE referee_user_id=$1', [source.userId])).rows[0].n, 1)
    const row = (await pool.query('SELECT ip_hash_referee,referee_promo_code_id FROM referrals WHERE id=$1', [primary.referralId])).rows[0]
    assert.equal(row.ip_hash_referee, '0123456789abcdef'); assert.equal(row.referee_promo_code_id, primary.promotionId)
    await assert.rejects(db.transaction(tx => replacePromotion(tx, { vendorId: null, promoId: primary.promotionId }, {
      definition: { ...campaign.promotion, valueAmount: 800n }, recipientUserIds: [referrer],
    })), error => error.code === 'PROMOTION_POLICY_LOCKED')
  }
  {
    const source = await register(db, referrer)
    const outcomes = await contend(source.userId, [q => issue(q, source.userId), q => issue(q, source.userId, policy({ amountMinor: 500n }))])
    assert.equal(outcomes.filter(result => result.ok).length, 1)
    assert.equal(outcomes.find(result => !result.ok).error.code, 'WELCOME_CONFLICT')
    const winner = outcomes.find(result => result.ok).value
    assert.equal((await getPromotion(db, { vendorId: null, promoId: winner.promotionId })).promotion.valueAmount, winner.amountMinor)
    assert.equal((await pool.query('SELECT count(*)::integer AS n FROM promo_recipient WHERE user_id=$1', [source.userId])).rows[0].n, 1)
  }
  {
    const source = await register(db, referrer)
    await pool.query('UPDATE welcome_proof_settings SET unavailable=true WHERE id=1')
    const held = await issue(db, source.userId)
    assert.equal(held.bindingState, 'held'); assert.equal(held.promotionId, null)
    const firstReview = await review(db, admin, held, 'still-unavailable')
    assert.equal(firstReview.bindingState, 'held')
    await pool.query('UPDATE welcome_proof_settings SET unavailable=false WHERE id=1')
    const outcomes = await contend(source.userId, [q => review(q, admin, held, 'cleared'), q => review(q, admin, held, 'cleared')])
    assert.ok(outcomes.every(result => result.ok), outcomes.find(result => !result.ok)?.error)
    assert.deepEqual(outcomes[0].value, outcomes[1].value)
    assert.equal(outcomes[0].value.incentiveState, 'issued')
    assert.deepEqual(await review(db, admin, held, 'still-unavailable'), firstReview)
    assert.equal((await pool.query('SELECT count(*)::integer AS n FROM affiliate_welcome_review WHERE grant_id=$1', [held.id])).rows[0].n, 2)
    assert.equal((await pool.query('SELECT count(*)::integer AS n FROM promo_recipient WHERE user_id=$1', [source.userId])).rows[0].n, 1)
    await assert.rejects(review(db, { userId: referrer, isAdmin: true }, held, 'cleared'), error => error.code === 'WELCOME_CONFLICT')
  }
  {
    const source = await register(db, referrer)
    await pool.query('UPDATE welcome_proof_settings SET unavailable=true WHERE id=1')
    const held = await issue(db, source.userId)
    await pool.query('UPDATE welcome_proof_settings SET unavailable=false WHERE id=1')
    const outcomes = await contend(source.userId, [q => review(q, admin, held, 'accept-race'), q => review(q, admin, held, 'reject-race', 'reject')])
    assert.equal(outcomes.filter(result => result.ok).length, 1)
    assert.equal(outcomes.find(result => !result.ok).error.code, 'WELCOME_REVIEW_REQUIRED')
    const winner = outcomes.find(result => result.ok).value
    const count = (await pool.query('SELECT count(*)::integer AS n FROM promo_recipient WHERE user_id=$1', [source.userId])).rows[0].n
    assert.equal(count, winner.bindingState === 'accepted' ? 1 : 0)
    assert.equal((await pool.query('SELECT count(*)::integer AS n FROM affiliate_welcome_review WHERE grant_id=$1', [held.id])).rows[0].n, 1)
    assert.deepEqual(await issue(db, source.userId), winner)
  }
  {
    const source = await register(db, referrer)
    await pool.query('UPDATE welcome_proof_settings SET unavailable=true WHERE id=1')
    const held = await issue(db, source.userId, policy({ validForSeconds: 1 }))
    await delay(1100)
    await pool.query('UPDATE welcome_proof_settings SET unavailable=false WHERE id=1')
    const outcomes = await contend(source.userId, [q => review(q, admin, held, 'late-clear'), q => review(q, admin, held, 'late-clear')])
    assert.ok(outcomes.every(result => result.ok), outcomes.find(result => !result.ok)?.error)
    assert.deepEqual(outcomes[0].value, outcomes[1].value)
    assert.equal(outcomes[0].value.bindingState, 'accepted'); assert.equal(outcomes[0].value.incentiveState, 'expired')
    assert.deepEqual(outcomes[0].value.expiresAt, held.expiresAt)
    assert.equal((await pool.query('SELECT count(*)::integer AS n FROM promo_recipient WHERE user_id=$1', [source.userId])).rows[0].n, 0)
  }
  {
    await addPurchase(db, 'welcome-checkout', primary.userId, seller, 'friends')
    const input = { checkoutId: 'welcome-checkout', userId: primary.userId, vendorId: null, code: primary.promotionCode, holdSeconds: 300 }
    const outcomes = await contend(primary.userId, [q => q.transaction(tx => reservePromotion(tx, redemptionSource, input)), q => q.transaction(tx => reservePromotion(tx, redemptionSource, input))])
    assert.ok(outcomes.every(result => result.ok), outcomes.find(result => !result.ok)?.error)
    assert.deepEqual(outcomes[0].value, outcomes[1].value)
    const reservation = outcomes[0].value
    assert.equal(reservation.discount.total, 400n)
    await db.transaction(async tx => {
      await redemptionSource.readCheckout(tx, 'welcome-checkout')
      await tx.execute(sql`INSERT INTO welcome_proof_checkout_promo(checkout_id,reservation_id) VALUES ('welcome-checkout',${reservation.reservationId}::uuid)`)
      await tx.update(purchases).set({ state: 'committed' }).where(eq(purchases.id, 'welcome-checkout'))
      await commitPromotion(tx, redemptionSource, reservation)
    })
    await db.transaction(async tx => {
      const checkout = await redemptionSource.readCheckout(tx, 'welcome-checkout')
      const discountedTotal = checkout.cart.lines.reduce((sum, line) => sum + line.unitPrice * BigInt(line.qty), 0n) - reservation.discount.total
      assert.equal(discountedTotal, 1600n)
      await tx.insert(paymentReceipts).values({ checkoutId: 'welcome-checkout', ref: 'verified-discounted-payment',
        currency: checkout.cart.currency, paidMinor: discountedTotal, at: new Date() })
      await tx.update(purchases).set({ state: 'paid' }).where(eq(purchases.id, 'welcome-checkout'))
    })
    assert.equal((await db.transaction(tx => reconcilePromotion(tx, redemptionSource, reservation))).state, 'consumed')
    assert.equal((await getPromotion(db, { vendorId: null, promoId: primary.promotionId })).uses, 1)
    assert.deepEqual(await issue(db, primary.userId), primary)
    const stranger = await addUser(db)
    await addPurchase(db, 'foreign-checkout', stranger, seller, 'friends')
    await assert.rejects(db.transaction(tx => reservePromotion(tx, redemptionSource, { ...input, checkoutId: 'foreign-checkout', userId: stranger })),
      error => error.code === 'PROMOTION_REJECTED')
  }
  {
    const source = await register(db, referrer)
    await db.execute(sql`CREATE FUNCTION fail_final_welcome() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$`)
    await db.execute(sql`CREATE TRIGGER fail_final_welcome BEFORE INSERT ON affiliate_welcome_grant FOR EACH ROW EXECUTE FUNCTION fail_final_welcome()`)
    try {
      await assert.rejects(issue(db, source.userId), error => error.code === 'WELCOME_CONFLICT')
      assert.equal((await pool.query('SELECT count(*)::integer AS n FROM referrals WHERE referee_user_id=$1', [source.userId])).rows[0].n, 0)
      assert.equal((await pool.query('SELECT count(*)::integer AS n FROM promo_recipient WHERE user_id=$1', [source.userId])).rows[0].n, 0)
    } finally {
      await db.execute(sql`DROP TRIGGER fail_final_welcome ON affiliate_welcome_grant`)
      await db.execute(sql`DROP FUNCTION fail_final_welcome()`)
    }
    assert.equal((await issue(db, source.userId)).incentiveState, 'issued')
  }
  assert.equal(await getReferralWelcome(db, { userId: referrer }, { userId: primary.userId, programKey: 'friends' }), null)
  await assert.rejects(db.transaction(tx => issueReferralWelcome(tx, deps, { userId: referrer }, { userId: primary.userId, policy: policy() })), error => error.code === 'WELCOME_NOT_FOUND')
  await pushWelcomeSchema(db)
  assert.deepEqual(await getReferralWelcome(db, { userId: primary.userId }, { userId: primary.userId, programKey: 'friends' }), primary)
  // Isolating suite state must never disable the actual admission burst guard.
  const burstLink = await db.transaction(tx => createProgramLink(tx, { userId: referrer }, {
    operationId: 'admission-burst-proof', programKey: 'friends', kind: 'referral', targetPath: '/welcome',
  }))
  for (let index = 0; index < 11; index++) {
    const click = await db.transaction(tx => recordProgramClick(tx, { code: burstLink.code,
      operationId: `burst-${index}`, visitorRef: 'native_burst_visitor_reference_001', windowSeconds: 3600,
      security: { ipHash: 'cafecafecafecafe', refererUrl: 'https://publisher.example/article', country: 'US', userAgent: 'NativeWelcomeBrowser',
        secFetch: { secFetchMode: 'navigate', secFetchDest: 'document', secFetchSite: 'cross-site' },
        settings: { allowedCountries: ['US'], brandKeywordBlocklist: [], disallowedRefererHosts: [], couponDomains: [] } } }))
    if (index < 10) assert.equal(click.accepted, true, JSON.stringify(click))
    else { assert.equal(click.accepted, false); assert.ok(click.codes.includes('VELOCITY_BURST')) }
  }
  assert.equal(interleavings, 6)
  console.log('SMOKE PASS: affiliate/welcome public entrypoints, six observed PostgreSQL signup/review/redemption interleavings, one sealed recipient gift, historical replay, original expiry and full rollback')
} finally { _resetVelocityMap(); resetAdaptersForTest(); resetFraudAdapterRegistrationForTest(); await harness.stop() }
