import { OrderFinanceError } from './errors.js'
import type { OrderFinanceRefundItem } from './types.js'

interface OriginalRefundAllocation { totalMinor: bigint; vendorShareMinor: bigint; taxMinor: bigint; externalMinor: bigint }
export type RefundTargets = Omit<OrderFinanceRefundItem, 'itemId'>

/** Every two-bucket dimension is monotone; full principal returns each original allocation exactly. */
export function cumulativeRefundTargets(original: OriginalRefundAllocation, amountMinor: bigint): RefundTargets {
  if (amountMinor < 0n || amountMinor > original.totalMinor || original.totalMinor < 0n
    || [original.vendorShareMinor, original.taxMinor, original.externalMinor].some(value => value < 0n || value > original.totalMinor)) {
    throw new OrderFinanceError('ORDER_FINANCE_INTEGRITY')
  }
  const proportion = (part: bigint) => original.totalMinor === 0n ? 0n : amountMinor * part / original.totalMinor
  const vendorMinor = proportion(original.vendorShareMinor), taxMinor = proportion(original.taxMinor), externalMinor = proportion(original.externalMinor)
  return { amountMinor, vendorMinor, taxMinor, externalMinor, netMinor: amountMinor - taxMinor, creditMinor: amountMinor - externalMinor }
}
