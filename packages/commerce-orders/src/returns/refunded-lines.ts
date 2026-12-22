import { and, eq, inArray } from 'drizzle-orm'
import type { Querier } from '@openprim/db'
import { order, orderLine, refundIntent, type OrdersSchema } from '../schema.js'

/**
 * The lines whose money went back or is on its way back, so that nothing is delivered for them any more: every line once the
 * refunds cover the whole order. A refund claimed without line amounts counts only towards the whole order.
 */
export async function refundedLineIds<S extends OrdersSchema>(q: Querier<S>, orderId: string): Promise<Set<string>> {
  const [row] = await q.select({ status: order.status, total: order.total, subtotal: order.subtotal, shipping: order.shipping })
    .from(order).where(eq(order.id, orderId))
  if (!row) return new Set()
  const lines = await q.select({ id: orderLine.id, lineTotal: orderLine.lineTotal }).from(orderLine).where(eq(orderLine.orderId, orderId))
  const refunds = await q.select({ amount: refundIntent.amount, lines: refundIntent.lines }).from(refundIntent)
    .where(and(eq(refundIntent.orderId, orderId), inArray(refundIntent.status, ['pending', 'executed'])))

  const refunded = refunds.reduce((sum, refund) => sum + refund.amount, 0n)
  if (row.status === 'refunded' || (row.total > 0n && refunded >= row.total)) return new Set(lines.map((line) => line.id))
  return new Set(lines.filter((line) => {
    const back = refunds.reduce((sum, refund) => sum + BigInt(refund.lines?.[line.id] ?? '0'), 0n)
    // What the buyer paid for this line, with its share of tax and discount.
    const paid = row.subtotal === 0n ? 0n : line.lineTotal * (row.total - row.shipping) / row.subtotal
    return back > 0n && back >= paid
  }).map((line) => line.id))
}
