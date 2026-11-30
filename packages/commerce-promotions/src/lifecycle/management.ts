import { and, eq } from 'drizzle-orm'
import { getTransactionIdentity, type PostgresTransaction } from '@platform-modules/db'
import { promo } from '../schema.js'
import { PromotionLifecycleError, safely } from './errors.js'
import { clock, hydratePromotions, loadPromotion, ownerPredicate } from './readers.js'
import { promoRecipient, promoReservation, type PromotionLifecycleSchema } from './schema.js'
import type { CreatePromotionInput, ManagedPromotion, PromotionDefinition, PromotionOwner, PromotionTarget, ReplacePromotionInput } from './types.js'
import * as validate from './validate.js'

function values(definition: PromotionDefinition, owner: PromotionOwner): typeof promo.$inferInsert {
  return {
    code: definition.code, kind: definition.kind, valueBps: definition.valueBps ?? null,
    valueAmount: definition.valueAmount ?? null, currency: definition.currency ?? null,
    maxDiscountAmount: definition.maxDiscountAmount ?? null,
    bogoBuyQty: definition.bogo?.buyQty ?? null, bogoGetQty: definition.bogo?.getQty ?? null,
    scope: definition.scope, eligibility: definition.eligibility,
    funder: owner.vendorId === null ? 'platform' : 'vendor', vendorId: owner.vendorId,
    maxUses: definition.maxUses ?? null, perUserCap: definition.perUserCap ?? null,
    startsAt: definition.startsAt ?? null, endsAt: definition.endsAt ?? null,
    minOrderAmount: definition.minOrderAmount ?? null, maxOrderAmount: definition.maxOrderAmount ?? null,
    active: definition.active,
  }
}
async function replaceRecipients<S extends PromotionLifecycleSchema>(tx: PostgresTransaction<S>, promoId: string, recipients: string[]): Promise<void> {
  await tx.delete(promoRecipient).where(eq(promoRecipient.promoId, promoId))
  if (recipients.length) await tx.insert(promoRecipient).values(recipients.map(userId => ({ promoId, userId })))
}

/** Authenticated composition supplies the namespace; raw input cannot choose funder or stored IDs. */
export async function createPromotion<S extends PromotionLifecycleSchema>(
  tx: PostgresTransaction<S>, ownerInput: PromotionOwner, input: CreatePromotionInput,
): Promise<ManagedPromotion> {
  getTransactionIdentity(tx)
  const owner = validate.owner(ownerInput)
  validate.object(input, 'input')
  const operationId = validate.opaque(input.operationId, 'operationId')
  const definition = validate.definition(input.definition)
  const recipients = validate.recipients(input.recipientUserIds, definition)
  const creationHash = await validate.hash({ owner, operationId, definition, recipients })
  return safely(() => tx.transaction(async savepoint => {
    const now = await clock(savepoint)
    const [created] = await savepoint.insert(promo).values({ ...values(definition, owner), operationId, creationHash, createdAt: now, updatedAt: now })
      .onConflictDoNothing().returning()
    if (created) {
      await replaceRecipients(savepoint, created.id, recipients)
      return (await hydratePromotions(savepoint, [created]))[0]!
    }
    const [prior] = await savepoint.select().from(promo).where(and(ownerPredicate(owner), eq(promo.operationId, operationId))).limit(1).for('update')
    if (!prior || prior.creationHash !== creationHash) throw new PromotionLifecycleError('PROMOTION_CONFLICT')
    return (await hydratePromotions(savepoint, [prior]))[0]!
  }))
}

/** Full replacement is explicit; an accepted checkout promise freezes policy and recipients permanently. */
export async function replacePromotion<S extends PromotionLifecycleSchema>(
  tx: PostgresTransaction<S>, target: PromotionTarget, input: ReplacePromotionInput,
): Promise<ManagedPromotion> {
  getTransactionIdentity(tx)
  const owner = validate.owner(target)
  const promoId = validate.uuid(target.promoId, 'promoId')
  validate.object(input, 'input')
  const definition = validate.definition(input.definition)
  const recipients = validate.recipients(input.recipientUserIds, definition)
  return safely(() => tx.transaction(async savepoint => {
    const original = await loadPromotion(savepoint, owner, promoId, true)
    if (original.code !== definition.code) throw new PromotionLifecycleError('PROMOTION_CONFLICT')
    const [reservation] = await savepoint.select({ id: promoReservation.id }).from(promoReservation).where(eq(promoReservation.promoId, promoId)).limit(1)
    if (original.sealedAt !== null || original.uses > 0 || reservation) throw new PromotionLifecycleError('PROMOTION_POLICY_LOCKED')
    const [updated] = await savepoint.update(promo).set({ ...values(definition, owner), updatedAt: await clock(savepoint) })
      .where(and(eq(promo.id, promoId), ownerPredicate(owner))).returning()
    if (!updated) throw new PromotionLifecycleError('PROMOTION_INTEGRITY')
    await replaceRecipients(savepoint, promoId, recipients)
    return (await hydratePromotions(savepoint, [updated]))[0]!
  }))
}

/** Controls future reservations; existing promises keep their original allocation and eligibility. */
export async function setPromotionActive<S extends PromotionLifecycleSchema>(
  tx: PostgresTransaction<S>, target: PromotionTarget, activeInput: boolean,
): Promise<ManagedPromotion> {
  getTransactionIdentity(tx)
  const owner = validate.owner(target)
  const promoId = validate.uuid(target.promoId, 'promoId')
  const active = validate.flag(activeInput, 'active')
  return safely(() => tx.transaction(async savepoint => {
    await loadPromotion(savepoint, owner, promoId, true)
    const [updated] = await savepoint.update(promo).set({ active, updatedAt: await clock(savepoint) })
      .where(and(eq(promo.id, promoId), ownerPredicate(owner))).returning()
    if (!updated) throw new PromotionLifecycleError('PROMOTION_INTEGRITY')
    return (await hydratePromotions(savepoint, [updated]))[0]!
  }))
}

/** Permanently fixes the current policy and recipients; activation remains independently controlled. */
export async function sealPromotionPolicy<S extends PromotionLifecycleSchema>(
  tx: PostgresTransaction<S>, target: PromotionTarget,
): Promise<ManagedPromotion> {
  getTransactionIdentity(tx)
  const owner = validate.owner(target)
  const promoId = validate.uuid(target.promoId, 'promoId')
  return safely(() => tx.transaction(async savepoint => {
    const original = await loadPromotion(savepoint, owner, promoId, true)
    if (original.sealedAt !== null) return (await hydratePromotions(savepoint, [original]))[0]!
    const now = await clock(savepoint)
    const [sealed] = await savepoint.update(promo).set({ sealedAt: now, updatedAt: now })
      .where(and(eq(promo.id, promoId), ownerPredicate(owner))).returning()
    if (!sealed) throw new PromotionLifecycleError('PROMOTION_INTEGRITY')
    return (await hydratePromotions(savepoint, [sealed]))[0]!
  }))
}
