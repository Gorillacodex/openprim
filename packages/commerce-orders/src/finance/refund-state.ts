import { and, eq } from 'drizzle-orm'
import type { PostgresTransaction } from '@platform-modules/db'
import { orderFinanceRefund, type OrderFinanceSchema } from './schema.js'
import { databaseNow, integrity, type RefundRow } from './rows.js'

export type RefundProgress = Pick<RefundRow, 'state'> & Partial<Pick<RefundRow, 'providerRef' | 'errorCode' | 'dispatchedAt'>>
export async function updateRefund<S extends OrderFinanceSchema>(tx: PostgresTransaction<S>, row: RefundRow, changes: RefundProgress): Promise<RefundRow> {
  const [updated] = await tx.update(orderFinanceRefund).set({ ...changes, updatedAt: await databaseNow(tx) })
    .where(and(eq(orderFinanceRefund.id, row.id), eq(orderFinanceRefund.orderId, row.orderId), eq(orderFinanceRefund.state, row.state)))
    .returning()
  integrity(updated !== undefined && updated.state === changes.state && updated.requestHash === row.requestHash
    && updated.amountMinor === row.amountMinor && updated.externalMinor === row.externalMinor && updated.creditMinor === row.creditMinor
    && updated.currency === row.currency && updated.provider === row.provider
    && updated.providerRef === (changes.providerRef === undefined ? row.providerRef : changes.providerRef)
    && updated.errorCode === (changes.errorCode === undefined ? row.errorCode : changes.errorCode)
    && updated.dispatchedAt?.getTime() === (changes.dispatchedAt === undefined ? row.dispatchedAt : changes.dispatchedAt)?.getTime())
  return updated
}
