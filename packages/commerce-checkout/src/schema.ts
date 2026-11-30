import { sql } from 'drizzle-orm'
import { ordersSchema } from '@platform-modules/commerce-orders'
import { check, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'

export const checkoutSession = pgTable('checkout_session', {
  orderId: uuid('order_id').primaryKey(),
  clientSecret: text('client_secret').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

/** Identity and order binding commit atomically with the original charge claim. */
export const checkoutRequest = pgTable('checkout_request', {
  idempotencyKey: text('idempotency_key').primaryKey(),
  buyerUserId: uuid('buyer_user_id').notNull(),
  requestHash: text('request_hash').notNull(),
  orderId: uuid('order_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  uniqueIndex('checkout_request_order_uq').on(table.orderId),
  check('checkout_request_hash_chk', sql`${table.requestHash} ~ '^[0-9a-f]{64}$'`),
])

export const checkoutSchema = {
  checkoutSession,
  checkoutRequest,
}

export type CheckoutSchema = typeof checkoutSchema

export const checkoutDbSchema = { ...checkoutSchema, ...ordersSchema }

export type CheckoutDbSchema = typeof checkoutDbSchema
