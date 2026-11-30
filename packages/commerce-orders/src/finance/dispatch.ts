import { getTransactionIdentity, type PostgresTransaction } from '@platform-modules/db'
import type { OrderFinanceSchema } from './schema.js'
import type { OrderRefundDispatch } from './types.js'
import { databaseNow, refundContext, refundView } from './rows.js'
import { updateRefund } from './refund-state.js'
import { safely } from './errors.js'
import { uuid } from './validate.js'

/** Only the ready-state winner receives permission to submit outside the transaction. */
export async function claimOrderRefundDispatch<S extends OrderFinanceSchema>(tx: PostgresTransaction<S>, refundIdValue: string): Promise<OrderRefundDispatch | null> {
  getTransactionIdentity(tx)
  const refundId = uuid(refundIdValue, 'refundId')
  return safely(() => tx.transaction(async scoped => {
    const { finance, refund, intent } = await refundContext(scoped, refundId)
    if (refund.state !== 'ready') return null
    const submitted = await updateRefund(scoped, refund, { state: 'submitting', dispatchedAt: await databaseNow(scoped) })
    return { ...await refundView(scoped, submitted), refundKey: intent.refundKey, chargeKey: finance.chargeKey,
      provider: refund.provider, providerChargeRef: refund.externalMinor === 0n ? null : finance.providerRef }
  }))
}
