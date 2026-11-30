import { sql } from 'drizzle-orm'
import type { Querier } from '@platform-modules/db'
import type { OwnedCartSchema } from './schema.js'
import { safely } from './errors.js'

/** Only adoption intent metadata is added; current cart/store/ownership rows are never rewritten. */
export async function pushCartAdoptionSchema<S extends OwnedCartSchema>(q: Querier<S>): Promise<void> {
  await safely(async () => {
    await q.execute(sql`SELECT cart_id FROM owned_cart LIMIT 0`)
    await q.execute(sql`CREATE TABLE IF NOT EXISTS cart_adoption (
      source_owner_ref text NOT NULL, scope_key text NOT NULL, operation_id text NOT NULL, target_owner_ref text NOT NULL,
      currency text NOT NULL, request_hash text NOT NULL, source_cart_id uuid REFERENCES cart(id), target_cart_id uuid REFERENCES cart(id),
      result_source_revision integer NOT NULL, result_target_revision integer NOT NULL,
      PRIMARY KEY(source_owner_ref,scope_key,operation_id),
      CONSTRAINT cart_adoption_identity_ck CHECK(length(source_owner_ref) BETWEEN 1 AND 512 AND length(target_owner_ref) BETWEEN 1 AND 512
        AND source_owner_ref<>target_owner_ref AND scope_key ~ '^[A-Za-z0-9_-]{1,64}$' AND operation_id ~ '^[A-Za-z0-9_-]{1,128}$'
        AND currency ~ '^[A-Z]{3}$' AND request_hash ~ '^[a-f0-9]{64}$'),
      CONSTRAINT cart_adoption_source_ck CHECK((source_cart_id IS NULL AND result_source_revision=0) OR (source_cart_id IS NOT NULL AND result_source_revision BETWEEN 1 AND 2147483647)),
      CONSTRAINT cart_adoption_target_ck CHECK((target_cart_id IS NULL AND result_target_revision=0) OR (target_cart_id IS NOT NULL AND result_target_revision BETWEEN 1 AND 2147483647))
    )`)
  })
}
