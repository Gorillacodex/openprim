import { sql } from 'drizzle-orm'
import { check, integer, pgTable, primaryKey, text, uuid } from 'drizzle-orm/pg-core'
import { cart } from '../store-db/schema.js'
import { ownedCartSchema, type OwnedCartSchema } from './schema.js'

export const cartAdoption = pgTable('cart_adoption', {
  sourceOwnerRef: text('source_owner_ref').notNull(), scopeKey: text('scope_key').notNull(), operationId: text('operation_id').notNull(),
  targetOwnerRef: text('target_owner_ref').notNull(), currency: text('currency').notNull(), requestHash: text('request_hash').notNull(),
  sourceCartId: uuid('source_cart_id').references(() => cart.id), targetCartId: uuid('target_cart_id').references(() => cart.id),
  resultSourceRevision: integer('result_source_revision').notNull(), resultTargetRevision: integer('result_target_revision').notNull(),
}, t => [
  primaryKey({ columns: [t.sourceOwnerRef, t.scopeKey, t.operationId] }),
  check('cart_adoption_identity_ck', sql`length(${t.sourceOwnerRef}) BETWEEN 1 AND 512 AND length(${t.targetOwnerRef}) BETWEEN 1 AND 512 AND ${t.sourceOwnerRef} <> ${t.targetOwnerRef} AND ${t.scopeKey} ~ '^[A-Za-z0-9_-]{1,64}$' AND ${t.operationId} ~ '^[A-Za-z0-9_-]{1,128}$' AND ${t.currency} ~ '^[A-Z]{3}$' AND ${t.requestHash} ~ '^[a-f0-9]{64}$'`),
  check('cart_adoption_source_ck', sql`(${t.sourceCartId} IS NULL AND ${t.resultSourceRevision}=0) OR (${t.sourceCartId} IS NOT NULL AND ${t.resultSourceRevision} BETWEEN 1 AND 2147483647)`),
  check('cart_adoption_target_ck', sql`(${t.targetCartId} IS NULL AND ${t.resultTargetRevision}=0) OR (${t.targetCartId} IS NOT NULL AND ${t.resultTargetRevision} BETWEEN 1 AND 2147483647)`),
])
export type CartAdoptionSchema = OwnedCartSchema & { cartAdoption: typeof cartAdoption }
export const cartAdoptionSchema: CartAdoptionSchema = { ...ownedCartSchema, cartAdoption }
