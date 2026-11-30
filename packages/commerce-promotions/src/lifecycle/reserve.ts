import { and, eq, isNotNull } from 'drizzle-orm'
import { getTransactionIdentity, type PostgresTransaction } from '@platform-modules/db'
import { applyPromo } from '../apply.js'
import { validatePromo } from '../validate.js'
import { claimRedemptionQuota } from '../record-redemption.js'
import { rowToPromo } from '../reads.js'
import { promo } from '../schema.js'
import type { DiscountResult, Promo } from '../types.js'
import { readFacts, requestHash, verifyRequest } from './context.js'
import { PromotionLifecycleError, safely } from './errors.js'
import { clock, loadPromotion, loadReservation, ownerPredicate, snapshot, type ReservationRow } from './readers.js'
import { promoRecipient, promoReservation, promoReservationLine, type PromotionLifecycleSchema } from './schema.js'
import type { PromotionCheckoutFacts, PromotionCheckoutReader, PromotionReservation, ReservePromotionInput } from './types.js'
import * as validate from './validate.js'

async function replay<S extends PromotionLifecycleSchema>(tx: PostgresTransaction<S>, row: ReservationRow,
  input: ReservePromotionInput, facts: PromotionCheckoutFacts): Promise<PromotionReservation> {
  if (row.userId !== input.userId) throw new PromotionLifecycleError('PROMOTION_NOT_FOUND')
  await loadPromotion(tx, { vendorId: row.vendorId }, row.promoId, true)
  const locked = await loadReservation(tx, { reservationId: row.id, checkoutId: input.checkoutId, userId: input.userId }, true)
  await verifyRequest(locked, input, facts)
  return snapshot(tx, locked)
}
async function discount<S extends PromotionLifecycleSchema>(tx: PostgresTransaction<S>, promotion: Promo,
  facts: PromotionCheckoutFacts, now: Date, globalUses: number): Promise<DiscountResult> {
  const needsUser = promotion.perUserCap !== undefined || promotion.eligibility.firstPurchaseOnly
    || promotion.eligibility.membersOnly || promotion.eligibility.allowlistOnly
  if (facts.userId === null && needsUser) throw new PromotionLifecycleError('PROMOTION_REJECTED', undefined, 'authentication_required')
  const [recipient] = facts.userId === null ? [] : await tx.select({ userId: promoRecipient.userId }).from(promoRecipient)
    .where(and(eq(promoRecipient.promoId, promotion.id), eq(promoRecipient.userId, facts.userId))).limit(1)
  const lines = promotion.vendorId === null ? facts.cart.lines : facts.cart.lines.filter(line => line.vendorId === promotion.vendorId)
  const validation = validatePromo(promotion, { now, userId: facts.userId, cartCurrency: facts.cart.currency,
    cartSubtotal: facts.cart.lines.reduce((sum, line) => sum + line.unitPrice * BigInt(line.qty), 0n),
    lines, isFirstPurchase: facts.isFirstPurchase, isMember: facts.isMember, isAllowlisted: recipient !== undefined, globalUses })
  if (!validation.ok) throw new PromotionLifecycleError('PROMOTION_REJECTED', undefined, validation.reason)
  if (promotion.endsAt && now >= promotion.endsAt) throw new PromotionLifecycleError('PROMOTION_REJECTED', undefined, 'expired')
  const result = applyPromo(promotion, { currency: facts.cart.currency, lines })
  if (result.total === 0n) throw new PromotionLifecycleError('PROMOTION_REJECTED', undefined, 'no_discount')
  if (result.total < 0n || result.total > validate.MAX_MINOR || result.perLine.some(line => line.amount < 0n)
    || result.perLine.reduce((sum, line) => sum + line.amount, 0n) !== result.total) throw new PromotionLifecycleError('PROMOTION_INTEGRITY')
  return result
}

/** Reserves one immutable discount and quota unit for the complete authoritative checkout. */
export async function reservePromotion<S extends PromotionLifecycleSchema>(
  tx: PostgresTransaction<S>, reader: PromotionCheckoutReader<S>, inputValue: ReservePromotionInput,
): Promise<PromotionReservation> {
  getTransactionIdentity(tx)
  const input = validate.reserveInput(inputValue)
  return safely(() => tx.transaction(async savepoint => {
    const facts = await readFacts(savepoint, reader, input)
    const [existing] = await savepoint.select().from(promoReservation).where(eq(promoReservation.checkoutId, input.checkoutId)).limit(1)
    if (existing) return replay(savepoint, existing, input, facts)
    if (facts.state !== 'draft') throw new PromotionLifecycleError('PROMOTION_REJECTED', undefined, 'checkout_not_draft')
    const [row] = await savepoint.select().from(promo).where(and(eq(promo.code, input.code), ownerPredicate(input), isNotNull(promo.operationId))).limit(1).for('update')
    if (!row) throw new PromotionLifecycleError('PROMOTION_NOT_FOUND')
    const promotion = rowToPromo(row)
    const now = await clock(savepoint)
    const allocation = await discount(savepoint, promotion, facts, now, row.uses)
    const expiry = Math.min(now.getTime() + input.holdSeconds * 1000, promotion.endsAt?.getTime() ?? Infinity)
    const chargedUser = input.userId !== null && promotion.perUserCap !== undefined
    const [reserved] = await savepoint.insert(promoReservation).values({ promoId: row.id, checkoutId: input.checkoutId,
      userId: input.userId, vendorId: input.vendorId, codeSnapshot: input.code,
      requestHash: await requestHash(input, facts), holdSeconds: input.holdSeconds,
      currency: facts.cart.currency, funder: allocation.funder, amount: allocation.total, chargedUser,
      createdAt: now, expiresAt: new Date(expiry), state: 'reserved' }).onConflictDoNothing().returning()
    if (!reserved) {
      const [winner] = await savepoint.select().from(promoReservation).where(eq(promoReservation.checkoutId, input.checkoutId)).limit(1)
      if (!winner) throw new PromotionLifecycleError('PROMOTION_INTEGRITY')
      return replay(savepoint, winner, input, facts)
    }
    const userClaimed = await claimRedemptionQuota(savepoint, row.id, input.userId, true)
    if (userClaimed !== chargedUser) throw new PromotionLifecycleError('PROMOTION_INTEGRITY')
    await savepoint.insert(promoReservationLine).values(allocation.perLine.map((line, position) => ({ reservationId: reserved.id, lineId: line.lineId, amount: line.amount, position })))
    return snapshot(savepoint, reserved)
  }))
}
