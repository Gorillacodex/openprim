import { sql } from 'drizzle-orm'
import type { TransactionalDatabase } from '@platform-modules/db'
import type { AffiliateSchema } from '../schema.js'

export class PayoutFundingMigrationError extends Error {
  override readonly name = 'PayoutFundingMigrationError'
  readonly code = 'PAYOUT_FUNDING_MIGRATION' as const
  constructor() { super('PAYOUT_FUNDING_MIGRATION') }
}
export function isPayoutFundingMigrationError(error: unknown): error is PayoutFundingMigrationError {
  return typeof error === 'object' && error !== null && 'name' in error && error.name === 'PayoutFundingMigrationError'
    && 'code' in error && error.code === 'PAYOUT_FUNDING_MIGRATION'
}

/** Explicit operator setup of an installed payout schema. No account table or legacy balance is fabricated. */
export async function migrateReviewedPayoutFunding<S extends AffiliateSchema>(db: TransactionalDatabase<S>): Promise<void> {
  try {
    await db.transaction(async tx => {
      await tx.execute(sql`ALTER TABLE affiliate_payouts
        ADD COLUMN IF NOT EXISTS funding_account_id uuid,
        ADD COLUMN IF NOT EXISTS funding_owner_ref text,
        ALTER COLUMN user_id DROP NOT NULL,
        ALTER COLUMN enrollment_id DROP NOT NULL`)
      // Identify the obsolete FK by its precise relations/column, not a guessed generated name.
      // No CASCADE: unrelated constraints and real ledger-entry references must survive.
      await tx.execute(sql`DO $$
        DECLARE original_constraint record;
        BEGIN
          FOR original_constraint IN
            SELECT c.conname FROM pg_constraint c
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attname = 'ledger_entry_id'
            WHERE c.conrelid = 'affiliate_payouts'::regclass
              AND c.confrelid = 'affiliate_entries'::regclass
              AND c.contype = 'f' AND c.conkey = ARRAY[a.attnum]::smallint[]
          LOOP
            EXECUTE format('ALTER TABLE affiliate_payouts DROP CONSTRAINT %I', original_constraint.conname);
          END LOOP;
          IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'affiliate_payouts'::regclass AND conname = 'affiliate_payouts_funding_check') THEN
            ALTER TABLE affiliate_payouts ADD CONSTRAINT affiliate_payouts_funding_check CHECK (
              (user_id IS NOT NULL AND enrollment_id IS NOT NULL AND funding_account_id IS NULL AND funding_owner_ref IS NULL)
              OR (user_id IS NULL AND enrollment_id IS NULL AND funding_account_id IS NOT NULL AND funding_owner_ref IS NOT NULL)
            );
          END IF;
        END $$`)
      await tx.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS affiliate_payouts_one_active_account_idx
        ON affiliate_payouts(funding_account_id) WHERE status IN ('requested','approved','processing')`)
    })
  } catch {
    // Migration errors never disclose a stored owner's values or driver SQL diagnostics.
    throw new PayoutFundingMigrationError()
  }
}
