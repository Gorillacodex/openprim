import type { PostgresTransaction } from '@platform-modules/db'
import { accountsDbSchema } from '@platform-modules/ledger/accounts'
import type { PayoutRequest, PayoutRecipient } from '@platform-modules/billing/payouts'
import { PayoutError, assertPayoutRequest, formatPayoutAmount } from '@platform-modules/billing/payouts'
import { affiliateSchema, affiliatePayoutsTable, affiliatePayoutTransfersTable, type ReviewedPayoutState } from '../schema.js'

export const reviewedPayoutsDbSchema = { ...affiliateSchema, ...accountsDbSchema }
export type ReviewedPayoutsDbSchema = typeof reviewedPayoutsDbSchema
export type ReviewedPayoutFunding =
  | { readonly kind: 'affiliate'; readonly ownerId: string; readonly enrollmentId: string }
  | { readonly kind: 'account'; readonly accountId: string; readonly ownerRef: string }
export type PayoutApproval = { readonly kind: 'manual'; readonly actorId: string } | { readonly kind: 'automatic' }
export interface ReviewedPayout {
  readonly payoutId: string
  readonly funding: ReviewedPayoutFunding
  readonly amountMinor: bigint
  readonly currency: string
  readonly provider: string
  readonly recipient: PayoutRecipient
  readonly state: ReviewedPayoutState
  readonly providerRef: string | null
  readonly errorCode: string | null
}
export interface RequestReviewedPayoutInput extends PayoutRequest {
  readonly funding: ReviewedPayoutFunding
  readonly provider: string
  readonly minimumMinor: bigint
}
export interface SendReviewedPayoutInput {
  readonly payoutId: string
  readonly approval: PayoutApproval
  /** Server policy only. Omission does not enable automatic approval. */
  readonly automaticEnabled?: boolean
}
export interface ReconcileReviewedPayoutInput { readonly payoutId: string; readonly providerRef?: string }
export interface CancelReviewedPayoutInput { readonly payoutId: string; readonly funding: ReviewedPayoutFunding }
export type PayoutRow = { payout: typeof affiliatePayoutsTable.$inferSelect; transfer: typeof affiliatePayoutTransfersTable.$inferSelect }

export function payoutId(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) throw new PayoutError('PAYOUT_INVALID_INPUT')
  return value.toLowerCase()
}

export function copyFunding(value: ReviewedPayoutFunding): ReviewedPayoutFunding {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PayoutError('PAYOUT_INVALID_INPUT')
  if (value.kind === 'affiliate' && Object.keys(value).every(key => ['kind', 'ownerId', 'enrollmentId'].includes(key))) {
    return { kind: 'affiliate', ownerId: payoutId(value.ownerId), enrollmentId: payoutId(value.enrollmentId) }
  }
  if (value.kind === 'account' && Object.keys(value).every(key => ['kind', 'accountId', 'ownerRef'].includes(key))) {
    const ownerRef = value.ownerRef
    if (typeof ownerRef !== 'string' || ownerRef.length > 512 || !ownerRef.trim() || /[\u0000\ud800-\udfff]/u.test(ownerRef)) throw new PayoutError('PAYOUT_INVALID_INPUT')
    return { kind: 'account', accountId: payoutId(value.accountId), ownerRef }
  }
  throw new PayoutError('PAYOUT_INVALID_INPUT')
}

export function copyRequest(input: RequestReviewedPayoutInput): RequestReviewedPayoutInput {
  if (!input || typeof input !== 'object') throw new PayoutError('PAYOUT_INVALID_INPUT')
  const recipient = input.recipient
  const request = { payoutId: payoutId(input.payoutId), amountMinor: input.amountMinor, currency: input.currency,
    recipient: { kind: recipient?.kind, id: recipient?.id }, funding: copyFunding(input.funding),
    provider: input.provider, minimumMinor: input.minimumMinor }
  assertPayoutRequest(request)
  formatPayoutAmount(request.minimumMinor, 0)
  if (request.minimumMinor <= 0n || typeof request.provider !== 'string' || !/^[a-z][a-z0-9-]{1,39}$/.test(request.provider)) throw new PayoutError('PAYOUT_INVALID_INPUT')
  if (request.amountMinor < request.minimumMinor) throw new PayoutError('PAYOUT_BELOW_THRESHOLD')
  return request
}

export function storedFunding(row: PayoutRow['payout']): ReviewedPayoutFunding {
  if (row.userId !== null && row.enrollmentId !== null && row.fundingAccountId === null && row.fundingOwnerRef === null) {
    return { kind: 'affiliate', ownerId: row.userId, enrollmentId: row.enrollmentId }
  }
  if (row.userId === null && row.enrollmentId === null && row.fundingAccountId !== null && row.fundingOwnerRef !== null) {
    return { kind: 'account', accountId: row.fundingAccountId, ownerRef: row.fundingOwnerRef }
  }
  throw new PayoutError('PAYOUT_INVALID_STATE')
}

/** Foreign owner/source kind remains not-found; same-owner source reassignment is a conflict. */
export function checkFunding(actual: ReviewedPayoutFunding, expected: ReviewedPayoutFunding): void {
  if (actual.kind === 'account' && expected.kind === 'account') {
    if (actual.ownerRef !== expected.ownerRef) throw new PayoutError('PAYOUT_NOT_FOUND')
    if (actual.accountId !== expected.accountId) throw new PayoutError('PAYOUT_INVALID_STATE')
  } else if (actual.kind === 'affiliate' && expected.kind === 'affiliate') {
    if (actual.ownerId !== expected.ownerId) throw new PayoutError('PAYOUT_NOT_FOUND')
    if (actual.enrollmentId !== expected.enrollmentId) throw new PayoutError('PAYOUT_INVALID_STATE')
  } else throw new PayoutError('PAYOUT_NOT_FOUND')
}

export function snapshot(row: PayoutRow): ReviewedPayout {
  return { payoutId: row.payout.id, funding: storedFunding(row.payout), amountMinor: row.payout.amountAgorot,
    currency: row.transfer.currency, provider: row.transfer.provider,
    recipient: { kind: row.transfer.recipientKind, id: row.transfer.recipientId },
    state: row.transfer.state, providerRef: row.transfer.providerRef, errorCode: row.transfer.errorCode }
}

/** Whitelist the provider tuple. Never forward internal source/owner metadata. */
export function providerRequest(row: PayoutRow): PayoutRequest {
  return { payoutId: row.payout.id, amountMinor: row.payout.amountAgorot, currency: row.transfer.currency,
    recipient: { kind: row.transfer.recipientKind, id: row.transfer.recipientId } }
}

export function checkReplay(row: PayoutRow, input: RequestReviewedPayoutInput): void {
  checkFunding(storedFunding(row.payout), input.funding)
  if (row.payout.amountAgorot !== input.amountMinor || row.transfer.currency !== input.currency
    || row.transfer.provider !== input.provider || row.transfer.recipientKind !== input.recipient.kind
    || row.transfer.recipientId !== input.recipient.id) throw new PayoutError('PAYOUT_INVALID_STATE')
}

export function one<T>(rows: readonly T[]): T {
  if (rows.length !== 1 || rows[0] === undefined) throw new PayoutError('PAYOUT_INVALID_STATE')
  return rows[0]
}

/** Trusted consumer source check under the original funding/intent locks, before the unchanged send claim. */
export interface ReviewedPayoutPreflight<S extends ReviewedPayoutsDbSchema> {
  check(tx: PostgresTransaction<S>, payout: ReviewedPayout): Promise<void>
}
