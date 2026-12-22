/**
 * TOCTOU-safe affiliate payout ledger debit — shared by withdraw, fraud hold, and admin release.
 *
 * R4 audit-hardened money path — preserve byte-faithfully; do not casually refactor.
 */

import { and, eq, inArray, isNull, lt, sql } from 'drizzle-orm'
import type { PostgresTransaction, TransactionalDatabase } from '@openprim/db'
import { appendEntry, debitWithRead, ledgerEntries, type LedgerSchema } from '@openprim/ledger'
import {
  recomputeWithdrawable,
  walletVesting,
  type VestingSchema,
  type WalletVesting,
} from '@openprim/ledger/vesting'
import { InsufficientBalanceError, InvalidPayoutAmountError } from './errors.js'
import {
  affiliateEntriesTable,
  affiliateEnrollmentsTable,
  affiliatePayoutsTable,
  affiliatePayoutTransfersTable,
  type AffiliateSchema,
} from './schema.js'
import { computeOwnerEligibleAndPaid } from './maturity-sweep.js'
import { buildIdempotencyKey } from './accrual.js'

export interface PayoutDestination {
  accountId: string
  [k: string]: string
}

export interface PayoutExecutor {
  /**
   * CONTRACT (hard): execute MUST be idempotent on payoutId — the host adapter keys
   * its provider idempotency (Stripe idempotencyKey, …) on payoutId, so a crash-retry
   * of the SAME payout row never double-pays. The outside-the-tx boundary depends on it.
   *
   * Return `ok: false` ONLY when the money certainly did not move, because it gives the balance back. Throw when the
   * outcome is unknown, such as after a timeout: the payout then stays `processing` until it is resolved.
   */
  execute(req: {
    payoutId: string
    amountMinor: bigint
    destination: PayoutDestination
  }): Promise<
    | { ok: true; externalRefs: Record<string, string> }
    | { ok: false; code: string; error: string }
  >
}

export type SettlePayoutInput = {
  payoutId: string
}

export type SettlePayoutResult =
  | { ok: true; ledgerEntryId: string | null; externalRefs: Record<string, string> }
  | { ok: false; code: string; error: string; restored: boolean }

/** Sentinel when payout ledger row is missing or amount does not match. */
export class PayoutLedgerMismatchError extends Error {
  readonly code = 'PAYOUT_LEDGER_MISMATCH' as const
  readonly _affiliateError = 'PayoutLedgerMismatchError' as const

  constructor() {
    super('PAYOUT_LEDGER_MISMATCH')
    this.name = 'PayoutLedgerMismatchError'
  }
}

export function isPayoutLedgerMismatchError(e: unknown): e is PayoutLedgerMismatchError {
  return (
    typeof e === 'object' &&
    e !== null &&
    (e as { _affiliateError?: unknown })._affiliateError === 'PayoutLedgerMismatchError'
  )
}

function throwInsufficientForPayout(
  amountMinor: bigint,
  withdrawableMinor: bigint,
  maturedMinor: bigint,
): never {
  if (withdrawableMinor <= 0n || amountMinor > withdrawableMinor) {
    throw new InsufficientBalanceError('INSUFFICIENT_BALANCE', {
      requiredMinor: amountMinor,
      availableMinor: withdrawableMinor,
      bucket: 'withdrawable',
    })
  }
  throw new InsufficientBalanceError('INSUFFICIENT_BALANCE', {
    requiredMinor: amountMinor,
    availableMinor: maturedMinor,
    bucket: 'matured',
  })
}

/**
 * Lock wallet_vesting owner row, verify withdrawable+matured ceilings, append redemption
 * ledger row via core debitWithRead, decrement maturedMinor, recompute withdrawableMinor,
 * and link payout FK.
 *
 * Idempotent: if the ledger row already exists, balance is not double-debited.
 */
export async function debitPayoutInTx<
  S extends AffiliateSchema & LedgerSchema & VestingSchema,
>(
  tx: PostgresTransaction<S>,
  userId: string,
  payoutId: string,
  amountMinor: bigint,
): Promise<string> {
  if (amountMinor <= 0n) {
    throw new InvalidPayoutAmountError(amountMinor)
  }

  const idempotencyKey = buildIdempotencyKey('redemption', 'affiliate_payout', payoutId)

  const { inserted, id } = await debitWithRead(
    tx,
    {
      key: idempotencyKey,
      reason: 'redemption',
      ref: {
        sourceType: 'affiliate_payout',
        sourceId: payoutId,
        userId,
      },
      lock: {
        table: walletVesting,
        where: eq(walletVesting.ownerId, userId),
      },
    },
    async (locked: WalletVesting[]) => {
      const row = locked[0]
      const withdrawableMinor = row?.withdrawableMinor ?? 0n
      const maturedMinor = row?.maturedMinor ?? 0n

      if (
        withdrawableMinor <= 0n ||
        amountMinor > withdrawableMinor ||
        amountMinor > maturedMinor
      ) {
        throwInsufficientForPayout(amountMinor, withdrawableMinor, maturedMinor)
      }

      return {
        delta: -amountMinor,
        apply: async (applyTx) => {
          await applyTx
            .update(walletVesting)
            .set({
              maturedMinor: sql`${walletVesting.maturedMinor} - ${amountMinor}`,
              updatedAt: new Date(),
            })
            .where(eq(walletVesting.ownerId, userId))
        },
      }
    },
  )

  let entryId: string

  if (inserted && id !== null) {
    entryId = id

    await tx.insert(affiliateEntriesTable).values({
      entryId: id,
      ownerId: userId,
      entryType: 'redemption',
      sourceType: 'affiliate_payout',
      sourceId: payoutId,
      referralId: null,
      resolvedPct: null,
      memo: payoutId,
    })

    await tx
      .update(affiliatePayoutsTable)
      .set({ ledgerEntryId: id })
      .where(eq(affiliatePayoutsTable.id, payoutId))

    await recomputeWithdrawable(tx, { ownerId: userId }, async () => {
      const { eligibleMinor, paidMinor } = await computeOwnerEligibleAndPaid(tx, userId)
      return { eligibleMinor, paidMinor }
    })
  } else {
    const [existing] = await tx
      .select({ id: ledgerEntries.id })
      .from(ledgerEntries)
      .where(eq(ledgerEntries.idempotencyKey, idempotencyKey))
      .limit(1)

    if (!existing) {
      throw new Error(`PAYOUT_LEDGER_MISSING: ${payoutId}`)
    }

    entryId = existing.id

    await tx
      .update(affiliatePayoutsTable)
      .set({ ledgerEntryId: entryId })
      .where(eq(affiliatePayoutsTable.id, payoutId))
  }

  return entryId
}

/** Debit at most once — no-op when ledger_entry_id is already set. */
export async function ensurePayoutLedgerDebit<
  S extends AffiliateSchema & LedgerSchema & VestingSchema,
>(
  tx: PostgresTransaction<S>,
  payout: { id: string; userId: string; amountAgorot: bigint; ledgerEntryId: string | null },
): Promise<string> {
  if (payout.ledgerEntryId) return payout.ledgerEntryId
  return debitPayoutInTx(tx, payout.userId, payout.id, payout.amountAgorot)
}

/**
 * Admin settlement guard: idempotently ensure the redemption debit exists, then verify the
 * recorded ledger entry matches this payout — entryType 'redemption', sourceType 'affiliate_payout',
 * sourceId = payoutId, and the audit `-delta` equals `-amountAgorot` (bigint). Any mismatch throws
 * PayoutLedgerMismatchError. Returns the ledgerEntryId.
 */
export async function verifyPayoutReadyForSettlement<
  S extends AffiliateSchema & LedgerSchema & VestingSchema,
>(
  tx: PostgresTransaction<S>,
  payout: { id: string; userId: string; amountAgorot: bigint; ledgerEntryId: string | null },
): Promise<string> {
  const ledgerEntryId = await ensurePayoutLedgerDebit(tx, payout)

  const [row] = await tx
    .select({
      entryType: affiliateEntriesTable.entryType,
      sourceType: affiliateEntriesTable.sourceType,
      sourceId: affiliateEntriesTable.sourceId,
      delta: ledgerEntries.delta,
    })
    .from(affiliateEntriesTable)
    .innerJoin(ledgerEntries, eq(affiliateEntriesTable.entryId, ledgerEntries.id))
    .where(eq(affiliateEntriesTable.entryId, ledgerEntryId))
    .limit(1)

  if (
    !row ||
    row.entryType !== 'redemption' ||
    row.sourceType !== 'affiliate_payout' ||
    row.sourceId !== payout.id ||
    row.delta !== -payout.amountAgorot
  ) {
    throw new PayoutLedgerMismatchError()
  }

  return ledgerEntryId
}

/**
 * Restore wallet_vesting.maturedMinor after a failed/cancelled payout that already debited,
 * then recompute withdrawableMinor. Caller MUST mark the payout failed/cancelled in the same
 * tx before recompute so paidMinor excludes the released payout.
 * Idempotent on adjustment:affiliate_payout_reversal:<payoutId> (canonical key via buildIdempotencyKey; matches the fold + host-bridge reversal so cross-writer reversals dedup, never collide on affiliate_entries_idem_uq).
 */
export async function restorePayoutDebitInTx<
  S extends AffiliateSchema & LedgerSchema & VestingSchema,
>(
  tx: PostgresTransaction<S>,
  userId: string,
  payoutId: string,
  amountMinor: bigint,
): Promise<boolean> {
  if (amountMinor <= 0n) {
    throw new InvalidPayoutAmountError(amountMinor)
  }

  const reversalKey = buildIdempotencyKey('adjustment', 'affiliate_payout_reversal', payoutId)

  const { inserted, id } = await appendEntry(tx, {
    key: reversalKey,
    delta: amountMinor,
    reason: 'adjustment',
    ref: {
      sourceType: 'affiliate_payout_reversal',
      sourceId: payoutId,
      userId,
    },
  })

  if (!inserted || id === null) return false

  await tx
    .select()
    .from(walletVesting)
    .where(eq(walletVesting.ownerId, userId))
    .for('update')

  await tx
    .update(walletVesting)
    .set({
      maturedMinor: sql`${walletVesting.maturedMinor} + ${amountMinor}`,
      updatedAt: new Date(),
    })
    .where(eq(walletVesting.ownerId, userId))

  await tx.insert(affiliateEntriesTable).values({
    entryId: id,
    ownerId: userId,
    entryType: 'adjustment',
    sourceType: 'affiliate_payout_reversal',
    sourceId: payoutId,
    memo: `payout_failure_restore:${payoutId}`,
  })

  await recomputeWithdrawable(tx, { ownerId: userId }, async () => {
    const { eligibleMinor, paidMinor } = await computeOwnerEligibleAndPaid(tx, userId)
    return { eligibleMinor, paidMinor }
  })

  // A refund during the payout may have left a debt. It comes off the restored balance first, or it would block later payouts.
  await tx.update(walletVesting).set({
    maturedMinor: sql`greatest(${walletVesting.maturedMinor} - ${walletVesting.carriedDebtMinor}, 0)`,
    carriedDebtMinor: sql`greatest(${walletVesting.carriedDebtMinor} - ${walletVesting.maturedMinor}, 0)`,
    withdrawableMinor: sql`least(${walletVesting.withdrawableMinor}, greatest(${walletVesting.maturedMinor} - ${walletVesting.carriedDebtMinor}, 0))`,
    updatedAt: new Date(),
  }).where(eq(walletVesting.ownerId, userId))

  return true
}

/** A refund, debt or lost eligibility since the request means the balance no longer covers the payout. Locks the wallet. */
export async function payoutFundsChanged<S extends AffiliateSchema & LedgerSchema & VestingSchema>(
  tx: PostgresTransaction<S>,
  ownerId: string,
): Promise<boolean> {
  const [wallet] = await tx.select().from(walletVesting).where(eq(walletVesting.ownerId, ownerId)).for('update')
  const [unprocessedRefund] = await tx.select({ id: affiliateEntriesTable.entryId }).from(affiliateEntriesTable)
    .where(and(
      eq(affiliateEntriesTable.ownerId, ownerId),
      eq(affiliateEntriesTable.entryType, 'refund_clawback'),
      isNull(affiliateEntriesTable.consumedAt),
      // The clawback of a commission that has not matured is taken off when it does; that money was never in the balance.
      sql`NOT EXISTS (
        SELECT 1 FROM affiliate_entries earned
        JOIN ledger_entry_vesting vesting ON vesting.entry_id = earned.entry_id
        WHERE vesting.swept_at IS NULL
          AND earned.owner_id = ${affiliateEntriesTable.ownerId}
          AND earned.source_type = ${affiliateEntriesTable.sourceType}
          AND (${affiliateEntriesTable.sourceId} = 'clawback:' || earned.source_id
            OR starts_with(${affiliateEntriesTable.sourceId}, 'clawback:' || earned.source_id || ':'))
      )`,
    )).limit(1)
  const { eligibleMinor, paidMinor } = await computeOwnerEligibleAndPaid(tx, ownerId)
  return !wallet || wallet.carriedDebtMinor > 0n || unprocessedRefund !== undefined || eligibleMinor < paidMinor
}

type ClaimResult =
  | { kind: 'not_found' }
  | {
      kind: 'already_paid'
      ledgerEntryId: string | null
      stripeTransferId: string | null
      stripePayoutId: string | null
    }
  | { kind: 'in_progress' }
  | { kind: 'terminal' }
  | { kind: 'not_approved' }
  | { kind: 'invalid_amount' }
  | { kind: 'no_destination' }
  | { kind: 'inactive_enrollment' }
  | { kind: 'funds_changed' }
  | {
      kind: 'claimed'
      ledgerEntryId: string
      userId: string
      amountAgorot: bigint
      destination: PayoutDestination
    }

function paidExternalRefs(
  stripeTransferId: string | null,
  stripePayoutId: string | null,
): Record<string, string> {
  return {
    ...(stripeTransferId ? { transferId: stripeTransferId } : {}),
    ...(stripePayoutId ? { payoutId: stripePayoutId } : {}),
  }
}

/**
 * Money-out boundary (R4 audit-hardened): claim tx → executor OUTSIDE tx → persist/restore tx.
 * Idempotent on payoutId — already-paid rows return prior success without re-executing.
 */
export async function settlePayout<S extends AffiliateSchema & LedgerSchema & VestingSchema>(
  db: TransactionalDatabase<S>,
  executor: PayoutExecutor,
  input: SettlePayoutInput,
): Promise<SettlePayoutResult> {
  const claim = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        status: affiliatePayoutsTable.status,
        userId: affiliatePayoutsTable.userId,
        amountAgorot: affiliatePayoutsTable.amountAgorot,
        enrollmentId: affiliatePayoutsTable.enrollmentId,
        ledgerEntryId: affiliatePayoutsTable.ledgerEntryId,
        stripeTransferId: affiliatePayoutsTable.stripeTransferId,
        stripePayoutId: affiliatePayoutsTable.stripePayoutId,
        stripeAccountId: affiliateEnrollmentsTable.stripeAccountId,
        enrollmentStatus: affiliateEnrollmentsTable.status,
      })
      .from(affiliatePayoutsTable)
      .innerJoin(
        affiliateEnrollmentsTable,
        eq(affiliatePayoutsTable.enrollmentId, affiliateEnrollmentsTable.id),
      )
      .where(and(
        eq(affiliatePayoutsTable.id, input.payoutId),
        sql`NOT EXISTS (SELECT 1 FROM ${affiliatePayoutTransfersTable} reviewed WHERE reviewed.payout_id = ${affiliatePayoutsTable.id})`,
        sql`${affiliatePayoutsTable.userId} IS NOT NULL AND ${affiliatePayoutsTable.enrollmentId} IS NOT NULL AND ${affiliatePayoutsTable.fundingAccountId} IS NULL AND ${affiliatePayoutsTable.fundingOwnerRef} IS NULL`,
      ))
      .for('update')
      .limit(1)

    if (!row || row.userId === null || row.enrollmentId === null) {
      return { kind: 'not_found' as const }
    }

    if (row.status === 'paid') {
      return {
        kind: 'already_paid' as const,
        ledgerEntryId: row.ledgerEntryId,
        stripeTransferId: row.stripeTransferId,
        stripePayoutId: row.stripePayoutId,
      }
    }

    if (row.status === 'processing') {
      return { kind: 'in_progress' as const }
    }

    if (row.status === 'failed' || row.status === 'cancelled') {
      return { kind: 'terminal' as const }
    }

    if (row.status === 'requested') {
      return { kind: 'not_approved' as const }
    }

    if (row.status !== 'approved') {
      return { kind: 'not_found' as const }
    }

    if (row.amountAgorot <= 0n) {
      return { kind: 'invalid_amount' as const }
    }

    if (!row.stripeAccountId) {
      return { kind: 'no_destination' as const }
    }

    // The approval may be old: a suspension or a refund since then stops the money here.
    if (row.enrollmentStatus !== 'active') {
      return { kind: 'inactive_enrollment' as const }
    }
    if (await payoutFundsChanged(tx, row.userId)) {
      return { kind: 'funds_changed' as const }
    }

    const destination: PayoutDestination = { accountId: row.stripeAccountId }

    const ledgerEntryId = await verifyPayoutReadyForSettlement(tx, {
      id: input.payoutId,
      userId: row.userId,
      amountAgorot: row.amountAgorot,
      ledgerEntryId: row.ledgerEntryId,
    })

    await tx
      .update(affiliatePayoutsTable)
      .set({ status: 'processing', processingAt: new Date() })
      .where(eq(affiliatePayoutsTable.id, input.payoutId))

    return {
      kind: 'claimed' as const,
      ledgerEntryId,
      userId: row.userId,
      amountAgorot: row.amountAgorot,
      destination,
    }
  })

  if (claim.kind === 'not_found') {
    return { ok: false, code: 'PAYOUT_NOT_FOUND', error: 'payout row missing', restored: false }
  }

  if (claim.kind === 'already_paid') {
    return {
      ok: true,
      ledgerEntryId: claim.ledgerEntryId,
      externalRefs: paidExternalRefs(claim.stripeTransferId, claim.stripePayoutId),
    }
  }

  if (claim.kind === 'in_progress') {
    return {
      ok: false,
      code: 'PAYOUT_IN_PROGRESS',
      error: 'payout already processing',
      restored: false,
    }
  }

  if (claim.kind === 'terminal') {
    return {
      ok: false,
      code: 'PAYOUT_TERMINAL',
      error: 'payout row is terminal — retry requires a new payout',
      restored: false,
    }
  }

  if (claim.kind === 'not_approved') {
    return {
      ok: false,
      code: 'PAYOUT_NOT_APPROVED',
      error: 'payout is not approved for settlement',
      restored: false,
    }
  }

  if (claim.kind === 'invalid_amount') {
    return {
      ok: false,
      code: 'PAYOUT_INVALID_AMOUNT',
      error: 'payout amount must be positive',
      restored: false,
    }
  }

  if (claim.kind === 'no_destination') {
    return {
      ok: false,
      code: 'PAYOUT_NO_DESTINATION',
      error: 'enrollment has no payout destination',
      restored: false,
    }
  }

  if (claim.kind === 'inactive_enrollment') {
    return {
      ok: false,
      code: 'PAYOUT_INACTIVE_ENROLLMENT',
      error: 'enrollment is not active',
      restored: false,
    }
  }

  if (claim.kind === 'funds_changed') {
    return {
      ok: false,
      code: 'PAYOUT_FUNDS_CHANGED',
      error: 'the balance no longer covers this payout',
      restored: false,
    }
  }

  const amountMinor = claim.amountAgorot

  const execResult = await executor.execute({
    payoutId: input.payoutId,
    amountMinor,
    destination: claim.destination,
  })

  if (!execResult.ok) {
    const restored = await failProcessingPayout(db, input.payoutId, execResult.error)
    return {
      ok: false,
      code: execResult.code,
      error: execResult.error,
      restored,
    }
  }

  if (!(await persistPaid(db, input.payoutId, execResult.externalRefs))) {
    return {
      ok: false,
      code: 'PAYOUT_SWEPT_DURING_EXECUTION',
      error: 'reconcile: transfer landed after the payout was resolved as not sent',
      restored: true,
    }
  }

  return {
    ok: true,
    ledgerEntryId: claim.ledgerEntryId,
    externalRefs: execResult.externalRefs,
  }
}

/** Marks a processing payout failed and gives the balance back. False when another call settled the row first. */
async function failProcessingPayout<S extends AffiliateSchema & LedgerSchema & VestingSchema>(
  db: TransactionalDatabase<S>,
  payoutId: string,
  reason: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [failed] = await tx
      .update(affiliatePayoutsTable)
      .set({ status: 'failed', failedAt: new Date(), failureReason: reason })
      .where(and(eq(affiliatePayoutsTable.id, payoutId), legacyProcessing()))
      .returning({ userId: affiliatePayoutsTable.userId, amountAgorot: affiliatePayoutsTable.amountAgorot })
    if (!failed || failed.userId === null) return false
    return restorePayoutDebitInTx(tx, failed.userId, payoutId, failed.amountAgorot)
  })
}

/** Records a transfer that landed. False when the payout had already ended without it; the references are stored either way. */
async function persistPaid<S extends AffiliateSchema & LedgerSchema & VestingSchema>(
  db: TransactionalDatabase<S>,
  payoutId: string,
  externalRefs: Record<string, string>,
): Promise<boolean> {
  const refs = { stripeTransferId: externalRefs.transferId ?? null, stripePayoutId: externalRefs.payoutId ?? null }
  return db.transaction(async (tx) => {
    const [paid] = await tx
      .update(affiliatePayoutsTable)
      .set({ status: 'paid', paidAt: new Date(), ...refs })
      .where(and(eq(affiliatePayoutsTable.id, payoutId), legacyProcessing()))
      .returning({ id: affiliatePayoutsTable.id })
    if (paid) return true

    const [row] = await tx
      .update(affiliatePayoutsTable)
      .set(refs)
      .where(eq(affiliatePayoutsTable.id, payoutId))
      .returning({ status: affiliatePayoutsTable.status })
    return row?.status === 'paid'
  })
}

const legacyProcessing = () => and(eq(affiliatePayoutsTable.status, 'processing'), legacyPayout())

/** A payout of this path; reviewed and account-funded payouts have their own. */
function legacyPayout() {
  return and(
    sql`NOT EXISTS (SELECT 1 FROM ${affiliatePayoutTransfersTable} reviewed WHERE reviewed.payout_id = ${affiliatePayoutsTable.id})`,
    sql`${affiliatePayoutsTable.userId} IS NOT NULL AND ${affiliatePayoutsTable.enrollmentId} IS NOT NULL AND ${affiliatePayoutsTable.fundingAccountId} IS NULL AND ${affiliatePayoutsTable.fundingOwnerRef} IS NULL`,
  )
}

/**
 * Gives up a payout that was requested or approved but not sent, for example after `PAYOUT_FUNDS_CHANGED`, and gives its
 * balance back. False when it is under way or has ended. Reviewed payouts use `cancelReviewedPayout`.
 */
export async function cancelPayout<S extends AffiliateSchema & LedgerSchema & VestingSchema>(
  db: TransactionalDatabase<S>,
  input: { payoutId: string },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [cancelled] = await tx
      .update(affiliatePayoutsTable)
      .set({ status: 'cancelled' })
      .where(and(
        eq(affiliatePayoutsTable.id, input.payoutId),
        inArray(affiliatePayoutsTable.status, ['requested', 'approved']),
        legacyPayout(),
      ))
      .returning({
        userId: affiliatePayoutsTable.userId,
        amountAgorot: affiliatePayoutsTable.amountAgorot,
        ledgerEntryId: affiliatePayoutsTable.ledgerEntryId,
      })
    if (!cancelled || cancelled.userId === null) return false
    if (cancelled.ledgerEntryId !== null) {
      // Checks that the debit is of this payout and amount before giving it back.
      await verifyPayoutReadyForSettlement(tx, { ...cancelled, id: input.payoutId, userId: cancelled.userId })
      await restorePayoutDebitInTx(tx, cancelled.userId, input.payoutId, cancelled.amountAgorot)
    }
    return true
  })
}

/** Stripe keeps an idempotency key for at least 24 hours. After that, sending again could pay twice. */
const RESEND_WINDOW_MS = 23 * 60 * 60 * 1000
/** Longer than the resend window, so that no sweep can still be sending a payout that is declared not sent. */
const NOT_SENT_AFTER_MS = 24 * 60 * 60 * 1000

/** What to send again, read just before sending: the payout may have been resolved, or its owner suspended, since the sweep began. */
async function readResend<S extends AffiliateSchema & LedgerSchema & VestingSchema>(
  db: TransactionalDatabase<S>,
  payoutId: string,
): Promise<Parameters<PayoutExecutor['execute']>[0] | null> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        userId: affiliatePayoutsTable.userId,
        amountMinor: affiliatePayoutsTable.amountAgorot,
        processingAt: affiliatePayoutsTable.processingAt,
        accountId: affiliateEnrollmentsTable.stripeAccountId,
        enrollment: affiliateEnrollmentsTable.status,
      })
      .from(affiliatePayoutsTable)
      .innerJoin(affiliateEnrollmentsTable, eq(affiliatePayoutsTable.enrollmentId, affiliateEnrollmentsTable.id))
      .where(and(eq(affiliatePayoutsTable.id, payoutId), legacyProcessing()))
    if (!row || row.userId === null || !row.accountId || row.enrollment !== 'active') return null
    if (row.processingAt === null || Date.now() - row.processingAt.getTime() >= RESEND_WINDOW_MS) return null
    if (await payoutFundsChanged(tx, row.userId)) return null
    return { payoutId, amountMinor: row.amountMinor, destination: { accountId: row.accountId } }
  })
}

export type StuckPayoutSweep = {
  /** Payouts the provider confirmed during this sweep. */
  reclaimed: number
  /** Payouts whose outcome is still unknown. Look them up at the provider, then call `resolveStuckPayout`. */
  unresolved: string[]
}

/**
 * Settles payouts left in processing by a crash or a timeout. The money may have moved, so the balance is never given back
 * here. With `executor`, a recent payout is sent again under the same id, which returns the original transfer if there was one.
 */
export async function sweepStuckPayouts<S extends AffiliateSchema & LedgerSchema & VestingSchema>(
  db: TransactionalDatabase<S>,
  olderThanMinutes = 10,
  executor?: PayoutExecutor,
): Promise<StuckPayoutSweep> {
  const stuck = await db
    .select({ id: affiliatePayoutsTable.id })
    .from(affiliatePayoutsTable)
    .where(
      and(
        legacyProcessing(),
        lt(
          affiliatePayoutsTable.processingAt,
          sql`now() - (${olderThanMinutes} * interval '1 minute')`,
        ),
      ),
    )

  let reclaimed = 0
  const unresolved: string[] = []

  for (const row of stuck) {
    const request = executor ? await readResend(db, row.id) : null
    let paid = false
    if (executor && request) {
      try {
        const result = await executor.execute(request)
        // A refusal now does not prove that the first attempt failed.
        paid = result.ok && (await persistPaid(db, row.id, result.externalRefs))
      } catch {
        paid = false
      }
    }
    if (paid) reclaimed += 1
    else unresolved.push(row.id)
  }

  return { reclaimed, unresolved }
}

/**
 * An administrator's answer for a payout whose outcome was unknown, after looking it up at the provider. `not_sent` gives
 * the balance back, and is `too_early` until a day after the payout started, because it may be sent again until then.
 * `not_waiting`: the payout had ended before or was never sent, so nothing was recorded.
 */
export async function resolveStuckPayout<S extends AffiliateSchema & LedgerSchema & VestingSchema>(
  db: TransactionalDatabase<S>,
  input: { payoutId: string; outcome: { status: 'paid'; externalRefs: Record<string, string> } | { status: 'not_sent'; reason: string } },
): Promise<'resolved' | 'too_early' | 'not_waiting'> {
  const { payoutId, outcome } = input
  const [waiting] = await db.select({
    // Rows a host wrote itself may lack the later times.
    since: sql<string>`coalesce(${affiliatePayoutsTable.processingAt}, ${affiliatePayoutsTable.approvedAt}, ${affiliatePayoutsTable.requestedAt})`,
  }).from(affiliatePayoutsTable)
    .where(and(eq(affiliatePayoutsTable.id, payoutId), legacyProcessing()))
  if (!waiting) return 'not_waiting'
  if (outcome.status === 'not_sent' && Date.now() - new Date(waiting.since).getTime() < NOT_SENT_AFTER_MS) return 'too_early'
  const done = outcome.status === 'paid'
    ? await persistPaid(db, payoutId, outcome.externalRefs)
    : await failProcessingPayout(db, payoutId, outcome.reason)
  return done ? 'resolved' : 'not_waiting'
}
