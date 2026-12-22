import { and, eq, lt, sql } from 'drizzle-orm'
import type { TransactionalDatabase } from '@openprim/db'
import { OrderNotChargeableError, OrderValidationError } from '../errors.js'
import { order, refundIntent, type OrdersSchema } from '../schema.js'
import { callRefundPort, settleRefundIntentInTx } from './execute-refund.js'
import type { RefundPort } from './types.js'

const DEFAULT_LIMIT = 100

export type RefundSweepFailure = {
  intentId: string
  orderId: string
  error: unknown
}

export type RefundSweepResult = {
  scanned: number
  settled: number
  stillPending: number
  failures: RefundSweepFailure[]
  /** Pass it as `after` to continue behind the refunds of this sweep; null when there are no more. */
  next: string | null
}

/** Settles refunds with an unknown outcome. `lookup` reads those that are too old to send again; without it they stay pending. */
export async function reconcileStuckRefunds(
  db: TransactionalDatabase<OrdersSchema>,
  refund: RefundPort,
  opts?: { olderThan?: Date; limit?: number; after?: string | null; lookup?: RefundPort },
): Promise<RefundSweepResult> {
  const limit = opts?.limit ?? DEFAULT_LIMIT

  const conditions = [and(eq(refundIntent.status, 'pending'), eq(refundIntent.financeManaged, false))]
  if (opts?.olderThan !== undefined) {
    conditions.push(lt(refundIntent.createdAt, opts.olderThan))
  }
  if (opts?.after) {
    // Compared in the database, whose timestamps are finer than a Date.
    conditions.push(sql`(${refundIntent.createdAt}, ${refundIntent.id}) > (
      SELECT seen.created_at, seen.id FROM refund_intent seen WHERE seen.id = ${opts.after}::uuid)`)
  }

  // Headless core: never write to console for unknown adopters. A caller works
  // through a backlog with `after: next`; sweeping again from the start would
  // meet the refunds that are still pending first.
  const pendingIntents = await db
    .select()
    .from(refundIntent)
    .where(and(...conditions))
    .orderBy(refundIntent.createdAt, refundIntent.id)
    .limit(limit)

  let settled = 0
  let stillPending = 0
  const failures: RefundSweepFailure[] = []

  for (const intent of pendingIntents) {
    try {
      const [orderRow] = await db
        .select({ chargeRef: order.chargeRef })
        .from(order)
        .where(eq(order.id, intent.orderId))

      if (!orderRow?.chargeRef) {
        failures.push({
          intentId: intent.id,
          orderId: intent.orderId,
          error: new OrderNotChargeableError(intent.orderId),
        })
        continue
      }

      if (intent.amount > BigInt(Number.MAX_SAFE_INTEGER)) {
        failures.push({
          intentId: intent.id,
          orderId: intent.orderId,
          error: new OrderValidationError('amount'),
        })
        continue
      }

      const res = await callRefundPort(db, { refund, lookup: opts?.lookup }, {
        refundKey: intent.refundKey,
        chargeKey: orderRow.chargeRef,
        refundId: intent.id,
        amount: Number(intent.amount),
      }, intent.createdAt)

      if (res.kind === 'pending') {
        stillPending++
        continue
      }

      const didSettle = await db.transaction((tx) =>
        settleRefundIntentInTx(tx, intent.id, intent.orderId, res.providerRef, res.refundKey),
      )

      if (didSettle) {
        settled++
      }
    } catch (error) {
      failures.push({ intentId: intent.id, orderId: intent.orderId, error })
    }
  }

  const next = pendingIntents.length === limit ? pendingIntents.at(-1)?.id ?? null : null
  return { scanned: pendingIntents.length, settled, stillPending, failures, next }
}
