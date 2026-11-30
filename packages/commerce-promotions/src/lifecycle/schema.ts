import { sql } from 'drizzle-orm'
import { bigint, boolean, check, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { promo, promotionsSchema, type PromotionsSchema } from '../schema.js'
import type { PromoFunder } from '../types.js'
import type { PromotionReservationState } from './types.js'

export const promoRecipient = pgTable('promo_recipient', {
  promoId: uuid('promo_id').notNull().references(() => promo.id),
  userId: text('user_id').notNull(),
}, table => [
  primaryKey({ columns: [table.promoId, table.userId] }),
  check('promo_recipient_user_check', sql`length(${table.userId}) BETWEEN 1 AND 200`),
])
export const promoReservation = pgTable('promo_reservation', {
  id: uuid('id').primaryKey().defaultRandom(),
  promoId: uuid('promo_id').notNull().references(() => promo.id),
  checkoutId: text('checkout_id').notNull(),
  userId: text('user_id'),
  vendorId: text('vendor_id'),
  codeSnapshot: text('code_snapshot').notNull(),
  requestHash: text('request_hash').notNull(),
  holdSeconds: integer('hold_seconds').notNull(),
  currency: text('currency').notNull(),
  funder: text('funder').$type<PromoFunder>().notNull(),
  amount: bigint('amount', { mode: 'bigint' }).notNull(),
  chargedUser: boolean('charged_user').notNull(),
  state: text('state').$type<PromotionReservationState>().notNull().default('reserved'),
  createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true, precision: 3 }).notNull(),
}, table => [
  uniqueIndex('promo_reservation_checkout_uq').on(table.checkoutId),
  index('promo_reservation_promo_idx').on(table.promoId),
  index('promo_reservation_expiry_idx').on(table.expiresAt, table.id).where(sql`${table.state} = 'reserved'`),
  check('promo_reservation_identity_check', sql`${table.checkoutId} ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$' AND ${table.requestHash} ~ '^[0-9a-f]{64}$' AND ${table.codeSnapshot} ~ '^[A-Z0-9_-]{1,64}$'`),
  check('promo_reservation_amount_check', sql`${table.amount} > 0 AND ${table.currency} ~ '^[A-Z]{3}$'`),
  check('promo_reservation_state_check', sql`${table.state} IN ('reserved','committed','consumed','released')`),
  check('promo_reservation_funder_check', sql`(${table.vendorId} IS NULL AND ${table.funder} = 'platform') OR (${table.vendorId} IS NOT NULL AND ${table.funder} = 'vendor')`),
  check('promo_reservation_hold_check', sql`${table.holdSeconds} BETWEEN 1 AND 86400 AND ${table.expiresAt} > ${table.createdAt}`),
  check('promo_reservation_user_check', sql`NOT ${table.chargedUser} OR ${table.userId} IS NOT NULL`),
])
export const promoReservationLine = pgTable('promo_reservation_line', {
  reservationId: uuid('reservation_id').notNull().references(() => promoReservation.id),
  lineId: text('line_id').notNull(),
  position: integer('position').notNull(),
  amount: bigint('amount', { mode: 'bigint' }).notNull(),
}, table => [
  primaryKey({ columns: [table.reservationId, table.lineId] }),
  uniqueIndex('promo_reservation_line_position_uq').on(table.reservationId, table.position),
  check('promo_reservation_line_value_check', sql`${table.amount} >= 0 AND ${table.position} BETWEEN 0 AND 255 AND length(${table.lineId}) BETWEEN 1 AND 128`),
])
export type PromotionLifecycleSchema = PromotionsSchema & {
  promoRecipient: typeof promoRecipient
  promoReservation: typeof promoReservation
  promoReservationLine: typeof promoReservationLine
}
export const promotionLifecycleSchema: PromotionLifecycleSchema = { ...promotionsSchema, promoRecipient, promoReservation, promoReservationLine }
