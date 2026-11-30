import { and, eq, isNull, sql, type SQL } from 'drizzle-orm'
import type { PostgresTransaction } from '@platform-modules/db'
import { accountReservations, assertAccountPayoutReady, consumeAccountReservation, ledgerAccounts, reserveAccountFunds, restoreAccountFunds } from '@platform-modules/ledger/accounts'
import { walletVesting } from '@platform-modules/ledger/vesting'
import { PayoutError, payoutRequestKey } from '@platform-modules/billing/payouts'
import { affiliateEntriesTable, affiliateEnrollmentsTable, affiliatePayoutsTable } from '../schema.js'
import { computeOwnerEligibleAndPaid } from '../maturity-sweep.js'
import { debitPayoutInTx, restorePayoutDebitInTx, verifyPayoutReadyForSettlement } from '../payout.js'
import { one, storedFunding, type PayoutRow, type RequestReviewedPayoutInput, type ReviewedPayoutFunding, type ReviewedPayoutsDbSchema } from './types.js'

/** All lifecycle writes use the same source-before-intent lock order. Frozen sources may record outcomes. */
export async function lockFunding<S extends ReviewedPayoutsDbSchema>(tx: PostgresTransaction<S>, funding: ReviewedPayoutFunding): Promise<void> {
  if (funding.kind === 'account') {
    const [account] = await tx.select({ id: ledgerAccounts.id }).from(ledgerAccounts)
      .where(and(eq(ledgerAccounts.id, funding.accountId), eq(ledgerAccounts.ownerRef, funding.ownerRef))).for('update')
    if (!account) throw new PayoutError('PAYOUT_NOT_FOUND')
  } else {
    const [enrollment] = await tx.select({ id: affiliateEnrollmentsTable.id }).from(affiliateEnrollmentsTable)
      .where(and(eq(affiliateEnrollmentsTable.id, funding.enrollmentId), eq(affiliateEnrollmentsTable.userId, funding.ownerId))).for('update')
    if (!enrollment) throw new PayoutError('PAYOUT_NOT_FOUND')
  }
}

export function fundingPredicate(funding: ReviewedPayoutFunding): SQL {
  return funding.kind === 'account'
    ? and(eq(affiliatePayoutsTable.fundingAccountId, funding.accountId), eq(affiliatePayoutsTable.fundingOwnerRef, funding.ownerRef), isNull(affiliatePayoutsTable.userId), isNull(affiliatePayoutsTable.enrollmentId))!
    : and(eq(affiliatePayoutsTable.userId, funding.ownerId), eq(affiliatePayoutsTable.enrollmentId, funding.enrollmentId), isNull(affiliatePayoutsTable.fundingAccountId), isNull(affiliatePayoutsTable.fundingOwnerRef))!
}

export function payoutPredicate(row: PayoutRow): SQL {
  return and(eq(affiliatePayoutsTable.id, row.payout.id), fundingPredicate(storedFunding(row.payout)))!
}

async function assertEnrollmentActive<S extends ReviewedPayoutsDbSchema>(tx: PostgresTransaction<S>, funding: Extract<ReviewedPayoutFunding, { kind: 'affiliate' }>): Promise<void> {
  const [enrollment] = await tx.select({ status: affiliateEnrollmentsTable.status }).from(affiliateEnrollmentsTable)
    .where(and(eq(affiliateEnrollmentsTable.id, funding.enrollmentId), eq(affiliateEnrollmentsTable.userId, funding.ownerId)))
  if (!enrollment || enrollment.status !== 'active') throw new PayoutError('PAYOUT_INACTIVE_ENROLLMENT')
}

/** The immutable payout key also names its reservation within the account's own journal domain. */
export async function reserveFunding<S extends ReviewedPayoutsDbSchema>(tx: PostgresTransaction<S>, request: RequestReviewedPayoutInput): Promise<void> {
  const funding = request.funding
  if (funding.kind === 'account') {
    const [occupied] = await tx.select({ id: accountReservations.id }).from(accountReservations)
      .where(and(eq(accountReservations.accountId, funding.accountId), eq(accountReservations.operationId, payoutRequestKey(request.payoutId)))).limit(1)
    if (occupied) throw new PayoutError('PAYOUT_INVALID_STATE')
    const reservation = await reserveAccountFunds(tx, { accountId: funding.accountId, ownerRef: funding.ownerRef,
      operationId: payoutRequestKey(request.payoutId), amountMinor: request.amountMinor, currency: request.currency, use: 'payout' })
    // A prior reservation of this operation without the corresponding payout is not a new valid request.
    if (reservation.state !== 'reserved' || reservation.restoredMinor !== 0n) throw new PayoutError('PAYOUT_INVALID_STATE')
    one(await tx.update(affiliatePayoutsTable).set({ ledgerEntryId: reservation.id })
      .where(and(eq(affiliatePayoutsTable.id, request.payoutId), fundingPredicate(funding))).returning({ id: affiliatePayoutsTable.id }))
  } else {
    await assertEnrollmentActive(tx, funding)
    await debitPayoutInTx(tx, funding.ownerId, request.payoutId, request.amountMinor)
  }
}

/** The journal link is valid only for this original payout, not a lookalike reservation. */
async function accountReservationForPayout<S extends ReviewedPayoutsDbSchema>(
  tx: PostgresTransaction<S>, row: PayoutRow,
  funding: Extract<ReviewedPayoutFunding, { kind: 'account' }>,
): Promise<string> {
  if (!row.payout.ledgerEntryId) throw new PayoutError('PAYOUT_INVALID_STATE')
  const [reservation] = await tx.select().from(accountReservations).where(and(
    eq(accountReservations.id, row.payout.ledgerEntryId), eq(accountReservations.accountId, funding.accountId),
  )).limit(1)
  if (!reservation || reservation.operationId !== payoutRequestKey(row.payout.id)
    || reservation.use !== 'payout' || reservation.amountMinor !== row.payout.amountAgorot
    || reservation.restoredMinor !== 0n || reservation.state !== 'reserved') throw new PayoutError('PAYOUT_INVALID_STATE')
  return reservation.id
}

export async function assertFundingReady<S extends ReviewedPayoutsDbSchema>(tx: PostgresTransaction<S>, row: PayoutRow): Promise<void> {
  const funding = storedFunding(row.payout)
  if (funding.kind === 'account') {
    const reservationId = await accountReservationForPayout(tx, row, funding)
    const reservation = await assertAccountPayoutReady(tx, { accountId: funding.accountId, ownerRef: funding.ownerRef }, reservationId)
    if (reservation.amountMinor !== row.payout.amountAgorot || reservation.currency !== row.transfer.currency) throw new PayoutError('PAYOUT_FUNDS_CHANGED')
    return
  }
  await assertEnrollmentActive(tx, funding)
  const [wallet] = await tx.select().from(walletVesting).where(eq(walletVesting.ownerId, funding.ownerId)).for('update')
  const [unprocessedRefund] = await tx.select({ id: affiliateEntriesTable.entryId }).from(affiliateEntriesTable)
    .where(and(eq(affiliateEntriesTable.ownerId, funding.ownerId), eq(affiliateEntriesTable.entryType, 'refund_clawback'), isNull(affiliateEntriesTable.consumedAt))).limit(1)
  const eligible = await computeOwnerEligibleAndPaid(tx, funding.ownerId)
  if (!wallet || wallet.carriedDebtMinor > 0n || unprocessedRefund || eligible.eligibleMinor < eligible.paidMinor) throw new PayoutError('PAYOUT_FUNDS_CHANGED')
  await verifyPayoutReadyForSettlement(tx, { id: row.payout.id, userId: funding.ownerId, amountAgorot: row.payout.amountAgorot, ledgerEntryId: row.payout.ledgerEntryId })
}

export async function consumeFunding<S extends ReviewedPayoutsDbSchema>(tx: PostgresTransaction<S>, row: PayoutRow): Promise<void> {
  const funding = storedFunding(row.payout)
  if (funding.kind !== 'account') return
  const reservationId = await accountReservationForPayout(tx, row, funding)
  const reservation = await consumeAccountReservation(tx, { accountId: funding.accountId, ownerRef: funding.ownerRef }, reservationId)
  if (reservation.amountMinor !== row.payout.amountAgorot || reservation.currency !== row.transfer.currency
    || reservation.use !== 'payout' || reservation.restoredMinor !== 0n) throw new PayoutError('PAYOUT_INVALID_STATE')
}

/** Principal release is not an earning. Source-specific helpers preserve their original debit keys. */
export async function restoreFunding<S extends ReviewedPayoutsDbSchema>(tx: PostgresTransaction<S>, row: PayoutRow): Promise<void> {
  const funding = storedFunding(row.payout)
  if (funding.kind === 'account') {
    const reservationId = await accountReservationForPayout(tx, row, funding)
    await restoreAccountFunds(tx, { accountId: funding.accountId, ownerRef: funding.ownerRef, reservationId,
      operationId: payoutRequestKey(row.payout.id), amountMinor: row.payout.amountAgorot, currency: row.transfer.currency })
    return
  }
  await restorePayoutDebitInTx(tx, funding.ownerId, row.payout.id, row.payout.amountAgorot)
  // Preserve the reviewed legacy principal/debt normalization; account normalization lives in ledger/accounts.
  one(await tx.update(walletVesting).set({
    maturedMinor: sql`greatest(${walletVesting.maturedMinor} - ${walletVesting.carriedDebtMinor}, 0)`,
    carriedDebtMinor: sql`greatest(${walletVesting.carriedDebtMinor} - ${walletVesting.maturedMinor}, 0)`,
    withdrawableMinor: sql`least(${walletVesting.withdrawableMinor}, greatest(${walletVesting.maturedMinor} - ${walletVesting.carriedDebtMinor}, 0))`,
    updatedAt: new Date(),
  }).where(eq(walletVesting.ownerId, funding.ownerId)).returning({ ownerId: walletVesting.ownerId }))
}
