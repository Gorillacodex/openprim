/**
 * marketplace blueprint · COMPOSE-DISTINCT seam — the multi-party ledger SPLIT.
 *
 * This is the ONLY money logic the marketplace authors that neither constituent preset (commerce,
 * community) owns. Per the extract skill (§2 axes), "marketplace splits = DOMAIN" — your product's
 * specific composition of capabilities, kept OUT of the shared module. So the split lives here in the
 * host, composed over `@platform-modules/ledger`'s REAL `appendEntry` (NOT a new module, NOT a billing
 * capability).
 *
 * TWO ALTITUDES of split (a real architectural nuance production billing code proves):
 *   1. PROVIDER-NATIVE (Pattern A — provider-in-charge → config): the Sumit adapter already settles
 *      directly to multiple vendor sub-accounts + a platform-fee leg via `req.sumit.vendorItems` +
 *      `platformAmountMinor` (packages/billing/src/sumit.ts) — Stripe Connect does the same via
 *      transfer_data/application_fee. That split is PROVIDER config, not a module.
 *   2. LEDGER-DOMAIN (this file): the platform's OWN append-only record of who is owed what — the
 *      UNIVERSAL source of truth that holds for ANY processor, including a plain charge that does not
 *      split natively. This is the split the blueprint exercises; altitude #1 is NAMED in the recipe.
 *
 * The split is recorded as TWO idempotent ledger entries that, BY CONSTRUCTION, sum to the gross the
 * buyer paid — no money is created or destroyed across the split (the money hard floor). `appendEntry`
 * is called DIRECTLY (no billing `LedgerSeam` bridge → no generic-variance cast needed, unlike the
 * commerce billing funnel): ledger's `appendEntry<S extends LedgerSchema>` unifies cleanly with the
 * ledger db's `Querier<LedgerSchema>`.
 */
import {
  appendEntry,
  ledgerEntries,
  type LedgerSchema,
} from '@platform-modules/ledger'
import { idempotencyKey } from '@platform-modules/billing'
import type { Querier } from '@platform-modules/db'

export type LedgerDb = Querier<LedgerSchema>

/** The allocation of one buyer charge across the two parties — sums to `gross` by construction. */
export type MarketplaceSplit = {
  /** Tax-inclusive total the buyer paid (agorot). */
  gross: bigint
  /** What the seller is owed (agorot) — net of the platform commission. */
  sellerNet: bigint
  /** What the platform retains (agorot) = commission + VAT it remits. */
  platformTake: bigint
  /** The platform commission alone (agorot), for audit/reporting. */
  commission: bigint
  /** The VAT the platform remits (agorot) — already inside `gross`. */
  vat: bigint
}

/**
 * Allocate an inclusive order across seller + platform. Compute ONE side (the commission) and DERIVE
 * the other as the remainder, so `sellerNet + platformTake === gross` ALWAYS — any integer-division
 * remainder lands with the seller (seller-favorable rounding; the invariant, not the rounding side, is
 * what the money floor requires). `commissionBps` is basis points (1000 = 10.00%).
 */
export function computeSplit(input: {
  net: bigint
  vat: bigint
  commissionBps: number
}): MarketplaceSplit {
  const gross = input.net + input.vat
  const commission = (input.net * BigInt(input.commissionBps)) / 10_000n
  const sellerNet = input.net - commission
  const platformTake = gross - sellerNet // = commission + vat; derived so the split always sums to gross
  return { gross, sellerNet, platformTake, commission, vat: input.vat }
}

export type RecordSplitResult = {
  /** Did THIS call insert the rows (false on an idempotent re-run — onConflictDoNothing). */
  sellerInserted: boolean
  platformInserted: boolean
}

/**
 * Persist the split as two append-only ledger entries, each keyed idempotently on the order so a
 * provider redelivery / double-submit can never double-allocate. Re-running with the same `orderId`
 * collapses both writes (`onConflictDoNothing`) — the journal stays at two entries.
 */
export async function recordMarketplaceSplit(
  db: LedgerDb,
  args: { orderId: string; sellerId: string; split: MarketplaceSplit },
): Promise<RecordSplitResult> {
  const seller = await appendEntry(db, {
    key: idempotencyKey(['mkt-split', 'payout', args.orderId]),
    delta: args.split.sellerNet,
    reason: 'seller_payout',
    ref: { party: 'seller', sellerId: args.sellerId, orderId: args.orderId },
  })
  const platform = await appendEntry(db, {
    key: idempotencyKey(['mkt-split', 'platform', args.orderId]),
    delta: args.split.platformTake,
    reason: 'platform_take',
    ref: { party: 'platform', orderId: args.orderId },
  })
  return { sellerInserted: seller.inserted, platformInserted: platform.inserted }
}

export type SplitEntry = { delta: bigint; reason: string; ref: Record<string, unknown> | null }

/** Read the split allocations back from the journal (proves the breakdown PERSISTED, not just computed). */
export async function readSplitEntries(db: LedgerDb): Promise<SplitEntry[]> {
  const rows = await db
    .select({ delta: ledgerEntries.delta, reason: ledgerEntries.reason, ref: ledgerEntries.ref })
    .from(ledgerEntries)
  return rows as SplitEntry[]
}
