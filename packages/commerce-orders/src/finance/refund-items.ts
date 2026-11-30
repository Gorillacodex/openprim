import { and, eq } from 'drizzle-orm'
import type { PostgresTransaction } from '@platform-modules/db'
import { orderFinanceItem, type OrderFinanceSchema } from './schema.js'
import { integrity, itemView, loadItems, refundItems, type ItemRow, type RefundRow } from './rows.js'
import { cumulativeRefundTargets, type RefundTargets } from './allocation.js'

interface ItemSettlement { original: ItemRow; target: RefundTargets }
/** An immutable claim may settle only the same still-available original component principal. */
export async function prepareRefundItems<S extends OrderFinanceSchema>(tx: PostgresTransaction<S>, refund: RefundRow): Promise<ItemSettlement[]> {
  const owned = new Map((await loadItems(tx, refund.orderId)).map(item => [item.itemId, item]))
  const claim = await refundItems(tx, refund.id)
  const prepared: ItemSettlement[] = []
  for (const delta of claim) {
    const original = owned.get(delta.itemId)
    integrity(original !== undefined && delta.amountMinor <= original.totalMinor - original.refundedMinor)
    const before = cumulativeRefundTargets(original, original.refundedMinor)
    const target = cumulativeRefundTargets(original, original.refundedMinor + delta.amountMinor)
    integrity(target.vendorMinor - before.vendorMinor === delta.vendorMinor && target.taxMinor - before.taxMinor === delta.taxMinor
      && target.netMinor - before.netMinor === delta.netMinor && target.externalMinor - before.externalMinor === delta.externalMinor
      && target.creditMinor - before.creditMinor === delta.creditMinor)
    prepared.push({ original, target })
  }
  return prepared
}
export async function applyRefundItems<S extends OrderFinanceSchema>(tx: PostgresTransaction<S>, orderId: string, prepared: ItemSettlement[]): Promise<void> {
  for (const { original, target } of prepared) {
    const [updated] = await tx.update(orderFinanceItem).set({ refundedMinor: target.amountMinor, refundedVendorMinor: target.vendorMinor,
      refundedTaxMinor: target.taxMinor, refundedNetMinor: target.netMinor, refundedExternalMinor: target.externalMinor,
      refundedCreditMinor: target.creditMinor })
      .where(and(eq(orderFinanceItem.orderId, orderId), eq(orderFinanceItem.itemId, original.itemId),
        eq(orderFinanceItem.refundedMinor, original.refundedMinor))).returning()
    integrity(updated !== undefined && updated.refundedMinor === target.amountMinor && updated.refundedVendorMinor === target.vendorMinor
      && updated.refundedTaxMinor === target.taxMinor && updated.refundedNetMinor === target.netMinor
      && updated.refundedExternalMinor === target.externalMinor && updated.refundedCreditMinor === target.creditMinor
      && updated.totalMinor === original.totalMinor && updated.externalMinor === original.externalMinor && updated.creditMinor === original.creditMinor
      && updated.vendorId === original.vendorId && updated.orderLineId === original.orderLineId)
    itemView(updated)
  }
}
