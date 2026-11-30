import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm'
import type { Querier } from '@platform-modules/db'
import { rowToPromo } from '../reads.js'
import { promo } from '../schema.js'
import { PromotionLifecycleError, safely } from './errors.js'
import { promoRecipient, promoReservation, promoReservationLine, type PromotionLifecycleSchema } from './schema.js'
import type { ExpiredPromotionReservationsPage, ListExpiredPromotionReservationsInput, ListPromotionsInput, ManagedPromotion,
  PromotionOwner, PromotionPage, PromotionReservation, PromotionReservationTarget, PromotionTarget } from './types.js'
import * as validate from './validate.js'

export type PromotionRow = typeof promo.$inferSelect
export type ReservationRow = typeof promoReservation.$inferSelect
export function ownerPredicate(scope: PromotionOwner) {
  return scope.vendorId === null ? isNull(promo.vendorId) : eq(promo.vendorId, scope.vendorId)
}
export async function clock<S extends PromotionLifecycleSchema>(q: Querier<S>): Promise<Date> {
  const result: unknown = await q.execute(sql`SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::text AS now`)
  const rows = Array.isArray(result) ? result : (result as { rows?: unknown[] })?.rows
  const value = rows?.[0] as { now?: unknown } | undefined
  if (typeof value?.now !== 'string') throw new PromotionLifecycleError('PROMOTION_INTEGRITY')
  const millis = Number(value.now)
  const now = new Date(millis)
  if (!/^-?\d{1,16}$/.test(value.now) || !Number.isSafeInteger(millis) || !Number.isFinite(now.getTime())) throw new PromotionLifecycleError('PROMOTION_INTEGRITY')
  return now
}
export async function loadPromotion<S extends PromotionLifecycleSchema>(q: Querier<S>, scope: PromotionOwner, promoId: string, lock = false): Promise<PromotionRow> {
  const query = q.select().from(promo).where(and(eq(promo.id, promoId), ownerPredicate(scope), isNotNull(promo.operationId))).limit(1)
  const [row] = await (lock ? query.for('update') : query)
  if (!row) throw new PromotionLifecycleError('PROMOTION_NOT_FOUND')
  return row
}
export async function hydratePromotions<S extends PromotionLifecycleSchema>(q: Querier<S>, rows: PromotionRow[]): Promise<ManagedPromotion[]> {
  if (!rows.length) return []
  const recipients = await q.select().from(promoRecipient).where(inArray(promoRecipient.promoId, rows.map(row => row.id))).orderBy(asc(promoRecipient.userId))
  const byPromo = new Map<string, string[]>()
  for (const row of recipients) {
    const entries = byPromo.get(row.promoId) ?? []
    entries.push(row.userId)
    byPromo.set(row.promoId, entries)
  }
  return rows.map(row => ({ promotion: rowToPromo(row), recipientUserIds: byPromo.get(row.id) ?? [], uses: row.uses, sealedAt: row.sealedAt }))
}
export async function getPromotion<S extends PromotionLifecycleSchema>(q: Querier<S>, target: PromotionTarget): Promise<ManagedPromotion | null> {
  validate.object(target, 'target')
  const scope = validate.owner(target)
  const promoId = validate.uuid(target.promoId, 'promoId')
  return safely(async () => {
    const [row] = await q.select().from(promo).where(and(eq(promo.id, promoId), ownerPredicate(scope), isNotNull(promo.operationId))).limit(1)
    return row ? (await hydratePromotions(q, [row]))[0]! : null
  })
}
export async function listPromotions<S extends PromotionLifecycleSchema>(q: Querier<S>, scopeInput: PromotionOwner, input: ListPromotionsInput): Promise<PromotionPage> {
  const scope = validate.owner(scopeInput)
  validate.object(input, 'input')
  const limit = validate.integer(input.limit, 'limit', 100)
  if (input.cursor !== undefined) validate.object(input.cursor, 'cursor')
  const cursor = input.cursor ? { createdAt: validate.date(input.cursor.createdAt, 'cursor.createdAt'), id: validate.uuid(input.cursor.id, 'cursor.id') } : null
  return safely(async () => {
    const predicates = [ownerPredicate(scope), isNotNull(promo.operationId)]
    if (cursor) predicates.push(or(lt(promo.createdAt, cursor.createdAt), and(eq(promo.createdAt, cursor.createdAt), lt(promo.id, cursor.id)))!)
    const rows = await q.select().from(promo).where(and(...predicates)).orderBy(desc(promo.createdAt), desc(promo.id)).limit(limit + 1)
    const selected = rows.slice(0, limit)
    const last = selected.at(-1)
    return { items: await hydratePromotions(q, selected), nextCursor: rows.length > limit && last ? { createdAt: last.createdAt, id: last.id } : null }
  })
}
export function reservationPredicate(target: PromotionReservationTarget) {
  return and(eq(promoReservation.id, target.reservationId), eq(promoReservation.checkoutId, target.checkoutId),
    target.userId === null ? isNull(promoReservation.userId) : eq(promoReservation.userId, target.userId))
}
export async function loadReservation<S extends PromotionLifecycleSchema>(q: Querier<S>, target: PromotionReservationTarget, lock = false): Promise<ReservationRow> {
  const query = q.select().from(promoReservation).where(reservationPredicate(target)).limit(1)
  const [row] = await (lock ? query.for('update') : query)
  if (!row) throw new PromotionLifecycleError('PROMOTION_NOT_FOUND')
  return row
}
export async function snapshot<S extends PromotionLifecycleSchema>(q: Querier<S>, row: ReservationRow): Promise<PromotionReservation> {
  const lines = await q.select().from(promoReservationLine).where(eq(promoReservationLine.reservationId, row.id)).orderBy(asc(promoReservationLine.position))
  if (row.amount <= 0n || lines.length > 256 || lines.reduce((sum, line) => sum + line.amount, 0n) !== row.amount) throw new PromotionLifecycleError('PROMOTION_INTEGRITY')
  return { reservationId: row.id, checkoutId: row.checkoutId, userId: row.userId, vendorId: row.vendorId,
    promoId: row.promoId, currency: row.currency, state: row.state, expiresAt: row.expiresAt,
    discount: { total: row.amount, funder: row.funder, perLine: lines.map(line => ({ lineId: line.lineId, amount: line.amount })) } }
}
export async function getPromotionReservation<S extends PromotionLifecycleSchema>(q: Querier<S>, targetInput: PromotionReservationTarget): Promise<PromotionReservation | null> {
  const target = validate.target(targetInput)
  return safely(async () => {
    const [row] = await q.select().from(promoReservation).where(reservationPredicate(target)).limit(1)
    return row ? snapshot(q, row) : null
  })
}
export async function listExpiredPromotionReservations<S extends PromotionLifecycleSchema>(q: Querier<S>, input: ListExpiredPromotionReservationsInput): Promise<ExpiredPromotionReservationsPage> {
  validate.object(input, 'input')
  const limit = validate.integer(input.limit, 'limit', 100)
  if (input.cursor !== undefined) validate.object(input.cursor, 'cursor')
  const cursor = input.cursor ? { expiresAt: validate.date(input.cursor.expiresAt, 'cursor.expiresAt'), id: validate.uuid(input.cursor.id, 'cursor.id') } : null
  return safely(async () => {
    const now = await clock(q)
    const predicates = [eq(promoReservation.state, 'reserved'), lte(promoReservation.expiresAt, now)]
    if (cursor) predicates.push(or(sql`${promoReservation.expiresAt} > ${cursor.expiresAt}`, and(eq(promoReservation.expiresAt, cursor.expiresAt), sql`${promoReservation.id} > ${cursor.id}::uuid`))!)
    const rows = await q.select().from(promoReservation).where(and(...predicates)).orderBy(asc(promoReservation.expiresAt), asc(promoReservation.id)).limit(limit + 1)
    const selected = rows.slice(0, limit)
    const last = selected.at(-1)
    return { items: selected.map(row => ({ reservationId: row.id, checkoutId: row.checkoutId, userId: row.userId })),
      nextCursor: rows.length > limit && last ? { expiresAt: last.expiresAt, id: last.id } : null }
  })
}
