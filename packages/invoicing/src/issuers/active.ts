import { and, eq } from 'drizzle-orm'
import { getTransactionIdentity, type PostgresTransaction } from '@platform-modules/db'
import { invoiceIssuerConnection, type InvoiceIssuersSchema } from './schema.js'
import type { InvoiceIssuer, InvoiceIssuerScope } from './types.js'
import { byId, view } from './rows.js'
import { integrity, InvoiceIssuerError, safely } from './errors.js'
import * as v from './validate.js'

export async function setInvoiceIssuerActive<S extends InvoiceIssuersSchema>(tx: PostgresTransaction<S>, scopeValue: InvoiceIssuerScope,
  issuerId: string, activeValue: boolean): Promise<InvoiceIssuer> {
  getTransactionIdentity(tx)
  const scope = v.scope(scopeValue), id = v.uuid(issuerId, 'issuerId'), active = v.flag(activeValue)
  return safely(() => tx.transaction(async scoped => {
    const original = await byId(scoped, scope, id, true)
    if (!original) throw new InvoiceIssuerError('ISSUER_NOT_FOUND')
    const projected = view(original)
    if (original.active === active) return projected
    const [updated] = await scoped.update(invoiceIssuerConnection).set({ active })
      .where(and(eq(invoiceIssuerConnection.id, id), eq(invoiceIssuerConnection.ownerRef, scope.ownerRef), eq(invoiceIssuerConnection.active, original.active))).returning()
    integrity(updated !== undefined && updated.active === active && updated.credentialEnvelope === original.credentialEnvelope && updated.keyId === original.keyId)
    const result = view(updated)
    integrity(JSON.stringify({ ...result, active: projected.active }) === JSON.stringify(projected))
    return result
  }))
}
