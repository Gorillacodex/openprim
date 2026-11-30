import { and, eq } from 'drizzle-orm'
import { getTransactionIdentity, type PostgresTransaction } from '@platform-modules/db'
import { order, orderLine, vendorSplit } from '../schema.js'
import { OrderFinanceError, safely } from './errors.js'
import { verifyAccountFunding } from './accounts.js'
import { databaseNow, financeView, integrity, loadOrder, type OrderRow } from './rows.js'
import { orderFinance, orderFinanceItem, type OrderFinanceSchema } from './schema.js'
import type { BindOrderFinanceInput, OrderFinance, OrderFinanceItemInput } from './types.js'
import * as validate from './validate.js'

interface PreparedItem { input: OrderFinanceItemInput; position: number; total: bigint; credit: bigint; external: bigint }
async function conservedItems<S extends OrderFinanceSchema>(tx: PostgresTransaction<S>, purchase: OrderRow, input: BindOrderFinanceInput): Promise<PreparedItem[]> {
  const lines = await tx.select().from(orderLine).where(eq(orderLine.orderId, purchase.id))
  const splits = await tx.select().from(vendorSplit).where(eq(vendorSplit.orderId, purchase.id))
  const byId = new Map(lines.map(line => [line.id, line])), used = new Set<string>()
  const sellers = new Set(lines.map(line => line.vendorId)), expected = new Map<string | null, bigint>(), actual = new Map<string | null, bigint>()
  let subtotal = 0n, shipping = 0n, discount = 0n, tax = 0n, prefix = 0n, creditAllocated = 0n
  const credit = input.credit?.amountMinor ?? 0n
  if (credit + input.externalMinor !== purchase.total || typeof purchase.shipping !== 'bigint') throw new OrderFinanceError('ORDER_FINANCE_CONFLICT')
  for (const split of splits) {
    integrity(typeof split.amount === 'bigint' && split.amount >= 0n && split.funder === (split.vendorId === null ? 'platform' : 'vendor'))
    actual.set(split.vendorId, (actual.get(split.vendorId) ?? 0n) + split.amount)
  }
  const prepared: PreparedItem[] = []
  for (const [position, item] of input.items.entries()) {
    const total = item.originalNetMinor - item.discountNetMinor + item.taxMinor
    if (item.discountNetMinor > item.originalNetMinor || total < 0n || item.originalNetMinor + item.taxMinor > validate.MAX_MINOR
      || item.vendorShareMinor > total || (item.vendorId === null && item.vendorShareMinor !== 0n)
      || item.platformTaxMinor > item.taxMinor || item.vendorShareMinor < item.taxMinor - item.platformTaxMinor
      || item.rewardBudgetMinor > total - item.vendorShareMinor - item.platformTaxMinor) throw new OrderFinanceError('ORDER_FINANCE_CONFLICT')
    if (item.orderLineId === null) {
      if (item.discountNetMinor !== 0n || (item.vendorId !== null && !sellers.has(item.vendorId))) throw new OrderFinanceError('ORDER_FINANCE_CONFLICT')
      shipping += item.originalNetMinor
    } else {
      const line = byId.get(item.orderLineId)
      if (!line || used.has(line.id) || line.vendorId !== item.vendorId || line.lineTotal !== item.originalNetMinor
        || line.unitPrice * BigInt(line.qty) !== item.originalNetMinor) throw new OrderFinanceError('ORDER_FINANCE_CONFLICT')
      used.add(line.id)
      subtotal += item.originalNetMinor
    }
    discount += item.discountNetMinor; tax += item.taxMinor
    if (item.vendorId !== null) expected.set(item.vendorId, (expected.get(item.vendorId) ?? 0n) + item.vendorShareMinor)
    expected.set(null, (expected.get(null) ?? 0n) + total - item.vendorShareMinor)
    prefix += total
    const nextCredit = purchase.total === 0n ? 0n : prefix * credit / purchase.total
    const itemCredit = nextCredit - creditAllocated
    integrity(itemCredit >= 0n && itemCredit <= total)
    prepared.push({ input: item, position, total, credit: itemCredit, external: total - itemCredit })
    creditAllocated = nextCredit
  }
  if (used.size !== lines.length || subtotal !== purchase.subtotal || shipping !== purchase.shipping || discount !== purchase.discount
    || tax !== purchase.tax || prefix !== purchase.total || creditAllocated !== credit) throw new OrderFinanceError('ORDER_FINANCE_CONFLICT')
  for (const key of new Set([...expected.keys(), ...actual.keys()])) {
    if ((expected.get(key) ?? 0n) !== (actual.get(key) ?? 0n)) throw new OrderFinanceError('ORDER_FINANCE_CONFLICT')
  }
  return prepared
}

/** Bind the immutable funding promise to the existing pending order; no charge or credit movement occurs. */
export async function bindOrderFinance<S extends OrderFinanceSchema>(tx: PostgresTransaction<S>, value: BindOrderFinanceInput): Promise<OrderFinance> {
  getTransactionIdentity(tx)
  const input = validate.binding(value)
  const requestHash = await validate.hash(input)
  return safely(() => tx.transaction(async scoped => {
    const purchase = await loadOrder(scoped, input.orderId, true)
    const [existing] = await scoped.select().from(orderFinance).where(eq(orderFinance.orderId, purchase.id)).limit(1).for('update')
    if (existing) {
      integrity(purchase.financeManaged)
      if (existing.requestHash !== requestHash) throw new OrderFinanceError('ORDER_FINANCE_CONFLICT')
      return financeView(scoped, existing)
    }
    if (purchase.financeManaged || purchase.status !== 'pending') throw new OrderFinanceError('ORDER_FINANCE_INVALID_STATE')
    const items = await conservedItems(scoped, purchase, input)
    if (input.credit) await verifyAccountFunding(scoped, input.credit, purchase.buyerUserId, purchase.currency, true)
    const [bound] = await scoped.insert(orderFinance).values({ orderId: purchase.id, requestHash, chargeKey: input.chargeKey,
      currency: purchase.currency, provider: input.provider, totalMinor: purchase.total, externalMinor: input.externalMinor,
      creditMinor: input.credit?.amountMinor ?? 0n, creditAccountId: input.credit?.accountId ?? null,
      creditOwnerRef: input.credit?.ownerRef ?? null, creditReservationId: input.credit?.reservationId ?? null,
      createdAt: await databaseNow(scoped) }).onConflictDoNothing().returning()
    if (!bound) throw new OrderFinanceError('ORDER_FINANCE_CONFLICT')
    await scoped.insert(orderFinanceItem).values(items.map(item => ({ orderId: purchase.id, itemId: item.input.id,
      position: item.position, orderLineId: item.input.orderLineId, vendorId: item.input.vendorId,
      originalNetMinor: item.input.originalNetMinor, discountNetMinor: item.input.discountNetMinor,
      taxMinor: item.input.taxMinor, platformTaxMinor: item.input.platformTaxMinor, vendorShareMinor: item.input.vendorShareMinor,
      rewardBudgetMinor: item.input.rewardBudgetMinor, totalMinor: item.total, externalMinor: item.external, creditMinor: item.credit,
      rateBasisPoints: item.input.rate.basisPoints, rateJurisdiction: item.input.rate.jurisdiction, rateRuleRef: item.input.rate.ruleRef })))
    const [marked] = await scoped.update(order).set({ financeManaged: true }).where(and(eq(order.id, purchase.id),
      eq(order.status, 'pending'), eq(order.financeManaged, false))).returning({ id: order.id })
    integrity(marked?.id === purchase.id)
    return financeView(scoped, bound)
  }))
}
