import { sql } from 'drizzle-orm'
import type { Querier } from '@platform-modules/db'
import type { CartSchema } from '../store-db/schema.js'
import { safely } from './errors.js'

/** Adds only owner/revision metadata; install the original cart store schema first. */
export async function pushOwnedCartSchema<S extends CartSchema>(q: Querier<S>): Promise<void> {
  await safely(async () => {
    await q.execute(sql`CREATE TABLE IF NOT EXISTS owned_cart (
      owner_ref text NOT NULL, scope_key text NOT NULL, currency text NOT NULL,
      cart_id uuid NOT NULL REFERENCES cart(id), revision integer NOT NULL,
      PRIMARY KEY(owner_ref,scope_key), CONSTRAINT owned_cart_cart_id_uq UNIQUE(cart_id),
      CONSTRAINT owned_cart_identity_ck CHECK(length(owner_ref) BETWEEN 1 AND 512 AND scope_key ~ '^[A-Za-z0-9_-]{1,64}$' AND currency ~ '^[A-Z]{3}$'),
      CONSTRAINT owned_cart_revision_ck CHECK(revision BETWEEN 1 AND 2147483647)
    )`)
    await q.execute(sql`CREATE TABLE IF NOT EXISTS owned_cart_operation (
      cart_id uuid NOT NULL REFERENCES owned_cart(cart_id), operation_id text NOT NULL, request_hash text NOT NULL,
      result_revision integer NOT NULL, PRIMARY KEY(cart_id,operation_id),
      CONSTRAINT owned_cart_operation_identity_ck CHECK(operation_id ~ '^[A-Za-z0-9_-]{1,128}$' AND request_hash ~ '^[a-f0-9]{64}$'),
      CONSTRAINT owned_cart_operation_revision_ck CHECK(result_revision BETWEEN 1 AND 2147483647)
    )`)
  })
}
