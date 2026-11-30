import { sql } from 'drizzle-orm'
import type { Querier } from '@platform-modules/db'
import type { PromotionsSchema } from '../schema.js'
import { upgradePromotionIdentity } from '../migrate.js'
import { safely } from './errors.js'

export async function pushPromotionLifecycleSchema<S extends PromotionsSchema>(q: Querier<S>): Promise<void> {
  await safely(async () => {
    await upgradePromotionIdentity(q)
    await q.execute(sql`CREATE TABLE IF NOT EXISTS promo_recipient (
      promo_id uuid NOT NULL REFERENCES promo(id), user_id text NOT NULL,
      PRIMARY KEY(promo_id,user_id),
      CONSTRAINT promo_recipient_user_check CHECK(length(user_id) BETWEEN 1 AND 200)
    )`)
    await q.execute(sql`CREATE TABLE IF NOT EXISTS promo_reservation (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), promo_id uuid NOT NULL REFERENCES promo(id),
      checkout_id text NOT NULL, user_id text, vendor_id text, code_snapshot text NOT NULL,
      request_hash text NOT NULL, hold_seconds integer NOT NULL, currency text NOT NULL,
      funder text NOT NULL, amount bigint NOT NULL, charged_user boolean NOT NULL,
      state text NOT NULL DEFAULT 'reserved', created_at timestamptz(3) NOT NULL DEFAULT now(),
      expires_at timestamptz(3) NOT NULL,
      CONSTRAINT promo_reservation_identity_check CHECK (
        checkout_id ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$' AND request_hash ~ '^[0-9a-f]{64}$'
        AND code_snapshot ~ '^[A-Z0-9_-]{1,64}$'),
      CONSTRAINT promo_reservation_amount_check CHECK (amount > 0 AND currency ~ '^[A-Z]{3}$'),
      CONSTRAINT promo_reservation_state_check CHECK (state IN ('reserved','committed','consumed','released')),
      CONSTRAINT promo_reservation_funder_check CHECK (
        (vendor_id IS NULL AND funder = 'platform') OR (vendor_id IS NOT NULL AND funder = 'vendor')),
      CONSTRAINT promo_reservation_hold_check CHECK (hold_seconds BETWEEN 1 AND 86400 AND expires_at > created_at),
      CONSTRAINT promo_reservation_user_check CHECK (NOT charged_user OR user_id IS NOT NULL)
    )`)
    await q.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS promo_reservation_checkout_uq ON promo_reservation(checkout_id)`)
    await q.execute(sql`CREATE INDEX IF NOT EXISTS promo_reservation_promo_idx ON promo_reservation(promo_id)`)
    await q.execute(sql`CREATE INDEX IF NOT EXISTS promo_reservation_expiry_idx ON promo_reservation(expires_at,id) WHERE state = 'reserved'`)
    await q.execute(sql`CREATE TABLE IF NOT EXISTS promo_reservation_line (
      reservation_id uuid NOT NULL REFERENCES promo_reservation(id), line_id text NOT NULL,
      position integer NOT NULL, amount bigint NOT NULL,
      PRIMARY KEY(reservation_id,line_id),
      CONSTRAINT promo_reservation_line_value_check CHECK (
        amount >= 0 AND position BETWEEN 0 AND 255 AND length(line_id) BETWEEN 1 AND 128)
    )`)
    await q.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS promo_reservation_line_position_uq ON promo_reservation_line(reservation_id,position)`)
  })
}
