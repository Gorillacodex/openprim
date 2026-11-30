import { sql } from 'drizzle-orm'
import type { TransactionalDatabase } from '@platform-modules/db'
import { pushSchema as catalog } from '@platform-modules/commerce-catalog'
import { pushSchema as inventory } from '@platform-modules/commerce-inventory'
import { pushSchema as orders } from '@platform-modules/commerce-orders'
import { pushAccountsSchema } from '@platform-modules/ledger/accounts'
import { pushOrderFinanceSchema } from '@platform-modules/commerce-orders/finance'
import { pushSchema as promotions } from '@platform-modules/commerce-promotions'
import { pushPromotionLifecycleSchema } from '@platform-modules/commerce-promotions/lifecycle'
import { pushSchema as fulfillment } from '@platform-modules/commerce-fulfillment'
import { pushManualSchema } from '@platform-modules/commerce-fulfillment/manual'
import { pushSchema as marketplace } from '@platform-modules/commerce-marketplace'
import { pushProgramsSchema } from '@platform-modules/affiliate/programs'
import { pushProgramConversionsSchema } from '@platform-modules/affiliate/conversions'
import { pushWelcomeSchema } from '@platform-modules/affiliate/welcome'
import { pushPurchaseSchema } from '@platform-modules/commerce-checkout/purchase'
import { pushMarketplaceSettlementSchema } from '@platform-modules/commerce-marketplace/settlement'
import { pushInvoiceIssuersSchema } from '@platform-modules/invoicing/issuers'
import { pushInvoiceDocumentsSchema } from '@platform-modules/invoicing/documents'
import { pushMarketplaceDocumentsSchema } from '@platform-modules/commerce-marketplace/documents'
import type { BlueprintSchema } from './schema.js'

/** Independent fixture DDL only. Every domain migration remains in its public module. */
export async function prepareDatabase(db: TransactionalDatabase<BlueprintSchema>): Promise<void> {
  await catalog(db); await inventory(db); await orders(db); await pushAccountsSchema(db); await pushOrderFinanceSchema(db)
  await promotions(db); await pushPromotionLifecycleSchema(db); await fulfillment(db); await pushManualSchema(db); await marketplace(db)
  const statements = [
    sql`CREATE TABLE blueprint_customer (id uuid PRIMARY KEY, name text NOT NULL, email text NOT NULL UNIQUE,
      status text NOT NULL CHECK(status IN ('active','suspended','closed')), is_member boolean NOT NULL,
      phone_index text, email_index text, visitor_ref text, created_at timestamptz(3) NOT NULL)`,
    sql`CREATE TABLE blueprint_registration (user_id uuid PRIMARY KEY REFERENCES blueprint_customer(id), event_id text NOT NULL UNIQUE,
      created_at timestamptz(3) NOT NULL, receipt_id uuid, visitor_ref text, bot_score integer)`,
    sql`CREATE TABLE blueprint_card (user_id uuid NOT NULL REFERENCES blueprint_customer(id), fingerprint text NOT NULL)`,
    sql`CREATE TABLE blueprint_fraud_settings (id integer PRIMARY KEY, config jsonb NOT NULL)`,
    sql`INSERT INTO blueprint_fraud_settings VALUES (1,'{}')`,
    sql`CREATE TABLE blueprint_provider_charge (key text PRIMARY KEY, ref text NOT NULL UNIQUE, amount bigint NOT NULL CHECK(amount>0),
      currency text NOT NULL, settled_at timestamptz(3) NOT NULL)`,
    sql`CREATE TABLE blueprint_provider_refund (key text PRIMARY KEY, charge_key text NOT NULL REFERENCES blueprint_provider_charge(key),
      ref text NOT NULL UNIQUE, amount bigint NOT NULL CHECK(amount>0), currency text NOT NULL)`,
    sql`CREATE TABLE blueprint_invoice_account (key text PRIMARY KEY, identity text NOT NULL UNIQUE)`,
    sql`CREATE TABLE blueprint_invoice_receipt (key text PRIMARY KEY, account_key text NOT NULL REFERENCES blueprint_invoice_account(key),
      original_spec text NOT NULL, currency text NOT NULL, document_type text NOT NULL, total_minor bigint NOT NULL CHECK(total_minor>=0), result jsonb NOT NULL)`,
    sql`CREATE TABLE blueprint_provider_payout (payout_id uuid PRIMARY KEY, original text NOT NULL,
      provider_ref text NOT NULL UNIQUE, paid boolean NOT NULL DEFAULT false)`,
    sql`CREATE TABLE affiliate_enrollments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL UNIQUE REFERENCES blueprint_customer(id),
      status text NOT NULL, commission_pct integer, enrolled_at timestamptz NOT NULL DEFAULT now(), suspended_at timestamptz, suspended_reason text,
      stripe_account_id text UNIQUE, stripe_status text NOT NULL DEFAULT 'none', stripe_payouts_enabled boolean NOT NULL DEFAULT false,
      stripe_updated_at timestamptz, tos_accepted_at timestamptz NOT NULL, tos_version text NOT NULL)`,
    sql`CREATE TABLE referral_links (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_user_id uuid NOT NULL REFERENCES blueprint_customer(id),
      code text NOT NULL UNIQUE, kind text NOT NULL DEFAULT 'referral', commission_pct_override integer, commission_window_days_override integer,
      active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now())`,
    sql`CREATE TABLE referrals (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), referrer_user_id uuid NOT NULL REFERENCES blueprint_customer(id),
      referee_user_id uuid NOT NULL UNIQUE REFERENCES blueprint_customer(id), link_id uuid NOT NULL REFERENCES referral_links(id),
      kind text NOT NULL, status text NOT NULL DEFAULT 'pending', qualified_at timestamptz, clicked_at timestamptz, commission_pct integer,
      commission_window_ends_at timestamptz, commission_orders_remaining integer, referee_promo_code_id uuid,
      visitor_id_referrer text, visitor_id_referee text, ip_hash_referee text, quarantined_at timestamptz, created_at timestamptz NOT NULL DEFAULT now())`,
    sql`CREATE TABLE fraud_events (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES blueprint_customer(id),
      referral_id uuid REFERENCES referrals(id), decision_point text NOT NULL, adapter text NOT NULL, action text NOT NULL,
      codes text[] NOT NULL DEFAULT '{}', detail jsonb, resolved_by uuid, resolved_at timestamptz, ts timestamptz NOT NULL DEFAULT now())`,
    sql`CREATE UNIQUE INDEX fraud_events_open_uq ON fraud_events(user_id,referral_id,decision_point,adapter) WHERE referral_id IS NOT NULL AND resolved_at IS NULL`,
    sql`CREATE UNIQUE INDEX fraud_events_open_noref_uq ON fraud_events(user_id,decision_point,adapter) WHERE referral_id IS NULL AND resolved_at IS NULL`,
    sql`CREATE TABLE affiliate_payouts (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, enrollment_id uuid REFERENCES affiliate_enrollments(id),
      funding_account_id uuid, funding_owner_ref text, amount_agorot bigint NOT NULL CHECK(amount_agorot>0), status text NOT NULL,
      requested_at timestamptz NOT NULL DEFAULT now(), approved_at timestamptz, approved_by_user_id uuid, processing_at timestamptz,
      paid_at timestamptz, failed_at timestamptz, failure_reason text, stripe_transfer_id text UNIQUE, stripe_payout_id text UNIQUE,
      idempotency_key text NOT NULL UNIQUE, ledger_entry_id uuid UNIQUE,
      CONSTRAINT affiliate_payouts_funding_check CHECK (
        (user_id IS NOT NULL AND enrollment_id IS NOT NULL AND funding_account_id IS NULL AND funding_owner_ref IS NULL) OR
        (user_id IS NULL AND enrollment_id IS NULL AND funding_account_id IS NOT NULL AND funding_owner_ref IS NOT NULL)))`,
    sql`CREATE UNIQUE INDEX affiliate_payouts_one_active_idx ON affiliate_payouts(user_id) WHERE status IN ('requested','approved','processing')`,
    sql`CREATE UNIQUE INDEX affiliate_payouts_one_active_account_idx ON affiliate_payouts(funding_account_id) WHERE status IN ('requested','approved','processing')`,
    sql`CREATE TABLE affiliate_payout_transfers (payout_id uuid PRIMARY KEY REFERENCES affiliate_payouts(id), provider text NOT NULL, currency text NOT NULL,
      recipient_kind text NOT NULL CHECK(recipient_kind IN ('email','account')), recipient_id text NOT NULL,
      state text NOT NULL DEFAULT 'ready' CHECK(state IN ('ready','submitting','submitted','pending','unknown','paid','failed','cancelled')),
      provider_ref text, approval_mode text, approved_by text, approved_at timestamptz, attempted_at timestamptz, checked_at timestamptz, error_code text,
      CONSTRAINT affiliate_payout_transfers_approval_check CHECK(approval_mode IS NULL OR approval_mode='automatic' OR (approval_mode='manual' AND approved_by IS NOT NULL)))`,
    sql`CREATE UNIQUE INDEX affiliate_payout_transfers_provider_ref_uq ON affiliate_payout_transfers(provider,provider_ref)`,
    sql`CREATE TABLE outbox (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), aggregate_type text NOT NULL, aggregate_id text NOT NULL,
      event_type text NOT NULL, payload jsonb NOT NULL, processed_at timestamptz, failed_at timestamptz,
      retry_count integer NOT NULL DEFAULT 0, last_error text, created_at timestamptz NOT NULL DEFAULT now())`,
  ]
  for (const statement of statements) await db.execute(statement)
  await pushProgramsSchema(db); await pushProgramConversionsSchema(db); await pushWelcomeSchema(db); await pushPurchaseSchema(db)
  await pushMarketplaceSettlementSchema(db); await pushInvoiceIssuersSchema(db); await pushInvoiceDocumentsSchema(db); await pushMarketplaceDocumentsSchema(db)
}
