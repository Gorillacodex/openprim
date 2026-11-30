import { and, eq, gt, sql } from 'drizzle-orm'
import { getTransactionIdentity, type PostgresTransaction } from '@platform-modules/db'
import { promo, promoUserUsage } from '../schema.js'
import { readFacts, requestIdentity, verifyRequest } from './context.js'
import { PromotionLifecycleError, safely } from './errors.js'
import { clock, loadPromotion, loadReservation, snapshot, type ReservationRow } from './readers.js'
import { promoReservation, type PromotionLifecycleSchema } from './schema.js'
import type { PromotionCheckoutReader, PromotionReservation, PromotionReservationState, PromotionReservationTarget } from './types.js'
import * as validate from './validate.js'

async function lockedContext<S extends PromotionLifecycleSchema>(tx: PostgresTransaction<S>, reader: PromotionCheckoutReader<S>, target: PromotionReservationTarget) {
  const facts = await readFacts(tx, reader, target)
  const initial = await loadReservation(tx, target)
  const promotion = await loadPromotion(tx, { vendorId: initial.vendorId }, initial.promoId, true)
  const row = await loadReservation(tx, target, true)
  await verifyRequest(row, requestIdentity(row), facts)
  return { facts, promotion, row, now: await clock(tx) }
}
async function transition<S extends PromotionLifecycleSchema>(tx: PostgresTransaction<S>, row: ReservationRow, state: PromotionReservationState): Promise<ReservationRow> {
  const [changed] = await tx.update(promoReservation).set({ state })
    .where(and(eq(promoReservation.id, row.id), eq(promoReservation.state, row.state))).returning()
  if (!changed) throw new PromotionLifecycleError('PROMOTION_INTEGRITY')
  return changed
}
async function release<S extends PromotionLifecycleSchema>(tx: PostgresTransaction<S>, row: ReservationRow, now: Date): Promise<PromotionReservation> {
  const changed = await transition(tx, row, 'released')
  const [global] = await tx.update(promo).set({ uses: sql`${promo.uses} - 1`, updatedAt: now })
    .where(and(eq(promo.id, row.promoId), gt(promo.uses, 0))).returning({ id: promo.id })
  if (!global) throw new PromotionLifecycleError('PROMOTION_INTEGRITY')
  if (row.chargedUser) {
    if (row.userId === null) throw new PromotionLifecycleError('PROMOTION_INTEGRITY')
    const [user] = await tx.update(promoUserUsage).set({ uses: sql`${promoUserUsage.uses} - 1`, updatedAt: now })
      .where(and(eq(promoUserUsage.promoId, row.promoId), eq(promoUserUsage.userId, row.userId), gt(promoUserUsage.uses, 0))).returning({ promoId: promoUserUsage.promoId })
    if (!user) throw new PromotionLifecycleError('PROMOTION_INTEGRITY')
  }
  return snapshot(tx, changed)
}

/** Runs in the same source transaction that commits to external payment, before provider I/O. */
export async function commitPromotion<S extends PromotionLifecycleSchema>(tx: PostgresTransaction<S>, reader: PromotionCheckoutReader<S>, targetInput: PromotionReservationTarget): Promise<PromotionReservation> {
  getTransactionIdentity(tx)
  const target = validate.target(targetInput)
  return safely(() => tx.transaction(async savepoint => {
    const { facts, promotion, row, now } = await lockedContext(savepoint, reader, target)
    if (row.state === 'committed' || row.state === 'consumed') return snapshot(savepoint, row)
    if (row.state !== 'reserved' || facts.state !== 'committed' || row.expiresAt <= now) throw new PromotionLifecycleError('PROMOTION_INVALID_STATE')
    if (promotion.eligibility.firstPurchaseOnly && !facts.isFirstPurchase) throw new PromotionLifecycleError('PROMOTION_REJECTED', undefined, 'not_first_purchase')
    return snapshot(savepoint, await transition(savepoint, row, 'committed'))
  }))
}

/** Cancels only an uncommitted or definitively cancelled source; it never guesses from elapsed time. */
export async function releasePromotion<S extends PromotionLifecycleSchema>(tx: PostgresTransaction<S>, reader: PromotionCheckoutReader<S>, targetInput: PromotionReservationTarget): Promise<PromotionReservation> {
  getTransactionIdentity(tx)
  const target = validate.target(targetInput)
  return safely(() => tx.transaction(async savepoint => {
    const { facts, row, now } = await lockedContext(savepoint, reader, target)
    if (row.state === 'released') {
      if (facts.state === 'paid') throw new PromotionLifecycleError('PROMOTION_INVALID_STATE')
      return snapshot(savepoint, row)
    }
    if (row.state === 'consumed' || !(facts.state === 'cancelled' || (row.state === 'reserved' && facts.state === 'draft'))) throw new PromotionLifecycleError('PROMOTION_INVALID_STATE')
    return release(savepoint, row, now)
  }))
}

/** Status resolution reads locked source evidence; no provider submission or quota re-claim exists here. */
export async function reconcilePromotion<S extends PromotionLifecycleSchema>(tx: PostgresTransaction<S>, reader: PromotionCheckoutReader<S>, targetInput: PromotionReservationTarget): Promise<PromotionReservation> {
  getTransactionIdentity(tx)
  const target = validate.target(targetInput)
  return safely(() => tx.transaction(async savepoint => {
    const { facts, row, now } = await lockedContext(savepoint, reader, target)
    if (row.state === 'consumed') return snapshot(savepoint, row)
    if (row.state === 'released') {
      if (facts.state === 'paid') throw new PromotionLifecycleError('PROMOTION_INVALID_STATE')
      return snapshot(savepoint, row)
    }
    if (facts.state === 'paid') {
      if (row.state !== 'committed') throw new PromotionLifecycleError('PROMOTION_INVALID_STATE')
      return snapshot(savepoint, await transition(savepoint, row, 'consumed'))
    }
    if (facts.state === 'cancelled' || (facts.state === 'draft' && row.state === 'reserved' && row.expiresAt <= now)) return release(savepoint, row, now)
    return snapshot(savepoint, row)
  }))
}
