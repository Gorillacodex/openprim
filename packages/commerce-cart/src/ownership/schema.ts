import { sql } from 'drizzle-orm'
import { check, integer, pgTable, primaryKey, text, unique, uuid } from 'drizzle-orm/pg-core'
import { cart, cartSchema, type CartSchema } from '../store-db/schema.js'

export const ownedCart = pgTable('owned_cart', {
  ownerRef: text('owner_ref').notNull(), scopeKey: text('scope_key').notNull(), currency: text('currency').notNull(),
  cartId: uuid('cart_id').notNull().references(() => cart.id), revision: integer('revision').notNull(),
}, t => [
  primaryKey({ columns: [t.ownerRef, t.scopeKey] }), unique('owned_cart_cart_id_uq').on(t.cartId),
  check('owned_cart_identity_ck', sql`length(${t.ownerRef}) BETWEEN 1 AND 512 AND ${t.scopeKey} ~ '^[A-Za-z0-9_-]{1,64}$' AND ${t.currency} ~ '^[A-Z]{3}$'`),
  check('owned_cart_revision_ck', sql`${t.revision} BETWEEN 1 AND 2147483647`),
])
export const ownedCartOperation = pgTable('owned_cart_operation', {
  cartId: uuid('cart_id').notNull().references(() => ownedCart.cartId), operationId: text('operation_id').notNull(),
  requestHash: text('request_hash').notNull(), resultRevision: integer('result_revision').notNull(),
}, t => [
  primaryKey({ columns: [t.cartId, t.operationId] }),
  check('owned_cart_operation_identity_ck', sql`${t.operationId} ~ '^[A-Za-z0-9_-]{1,128}$' AND ${t.requestHash} ~ '^[a-f0-9]{64}$'`),
  check('owned_cart_operation_revision_ck', sql`${t.resultRevision} BETWEEN 1 AND 2147483647`),
])
export type OwnedCartSchema = CartSchema & { ownedCart: typeof ownedCart; ownedCartOperation: typeof ownedCartOperation }
export const ownedCartSchema: OwnedCartSchema = { ...cartSchema, ownedCart, ownedCartOperation }
