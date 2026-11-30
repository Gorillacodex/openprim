import type { PostgresTransaction } from '@platform-modules/db'
import { invalid, PromotionLifecycleError } from './errors.js'
import type { PromotionLifecycleSchema } from './schema.js'
import type { PromotionCheckoutFacts, PromotionCheckoutIdentity, PromotionCheckoutReader, ReservePromotionInput } from './types.js'
import type { ReservationRow } from './readers.js'
import * as validate from './validate.js'

export async function readFacts<S extends PromotionLifecycleSchema>(
  tx: PostgresTransaction<S>, reader: PromotionCheckoutReader<S>, identity: PromotionCheckoutIdentity,
): Promise<PromotionCheckoutFacts> {
  if (!reader || typeof reader.readCheckout !== 'function') invalid('reader')
  const value = await reader.readCheckout(tx, identity.checkoutId)
  if (!value || value.checkoutId !== identity.checkoutId || value.userId !== identity.userId) throw new PromotionLifecycleError('PROMOTION_NOT_FOUND')
  const facts = validate.facts(value)
  if (facts.checkoutId !== identity.checkoutId || facts.userId !== identity.userId) throw new PromotionLifecycleError('PROMOTION_NOT_FOUND')
  return facts
}
export function requestIdentity(row: ReservationRow): ReservePromotionInput {
  return { checkoutId: row.checkoutId, userId: row.userId, vendorId: row.vendorId, code: row.codeSnapshot, holdSeconds: row.holdSeconds }
}
export function requestHash(input: ReservePromotionInput, facts: PromotionCheckoutFacts): Promise<string> {
  return validate.hash({ checkoutId: input.checkoutId, userId: input.userId, vendorId: input.vendorId,
    code: input.code, holdSeconds: input.holdSeconds, cart: facts.cart })
}
export async function verifyRequest(row: ReservationRow, input: ReservePromotionInput, facts: PromotionCheckoutFacts): Promise<void> {
  if (row.userId !== input.userId) throw new PromotionLifecycleError('PROMOTION_NOT_FOUND')
  if (row.requestHash !== await requestHash(input, facts)) throw new PromotionLifecycleError('PROMOTION_CONFLICT')
}
