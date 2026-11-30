import type { TransactionalDatabase } from '@platform-modules/db'
import type { InvoiceIssuerScope } from '../issuers/types.js'
import { keyring, provider as providerName } from '../issuers/validate.js'
import { byId as issuerById, view as issuerView } from '../issuers/rows.js'
import { loadVerifiedIssuerRequest } from '../issuers/envelope.js'
import type { InvoiceDocumentRuntime } from './types.js'
import type { InvoiceDocumentsSchema } from './schema.js'
import type { PreparedRow } from './rows.js'
import { InvoiceDocumentError } from './errors.js'
import * as v from './validate.js'

export function captureRuntime(input: InvoiceDocumentRuntime): InvoiceDocumentRuntime {
  v.object(input, 'runtime'); v.object(input.provider, 'runtime.provider')
  const name = providerName(input.provider.name)
  if (!input.provider.adapter || typeof input.provider.adapter.issue !== 'function') throw new InvoiceDocumentError('INVOICE_DOCUMENT_INVALID_INPUT', 'provider.issue')
  const adapter = { issue: input.provider.adapter.issue.bind(input.provider.adapter) }
  const suppliedReader = input.provider.reader
  if (suppliedReader !== undefined && (!suppliedReader || typeof suppliedReader.read !== 'function')) throw new InvoiceDocumentError('INVOICE_DOCUMENT_INVALID_INPUT', 'provider.read')
  const reader = suppliedReader === undefined ? undefined : { read: suppliedReader.read.bind(suppliedReader) }
  return { keyring: keyring(input.keyring), provider: { name, adapter, reader } }
}
/** Read original encrypted identity under a short issuer lock; provider I/O happens after it closes. */
export async function credentialsForDocument<S extends InvoiceDocumentsSchema>(db: TransactionalDatabase<S>, scope: InvoiceIssuerScope,
  runtime: InvoiceDocumentRuntime, row: PreparedRow, newIssue: boolean): Promise<Record<string,string>> {
  return db.transaction(async tx => {
    const issuer = await issuerById(tx, scope, row.issuerId, true)
    if (!issuer) throw new InvoiceDocumentError('INVOICE_DOCUMENT_NOT_FOUND')
    const checked = issuerView(issuer)
    if (checked.provider !== runtime.provider.name) throw new InvoiceDocumentError('INVOICE_DOCUMENT_CONFLICT')
    if (newIssue && !checked.active) throw new InvoiceDocumentError('INVOICE_DOCUMENT_INVALID_STATE')
    if (!checked.currencies.includes(row.currency) || !checked.languages.includes(row.language)) throw new InvoiceDocumentError('INVOICE_DOCUMENT_CONFLICT')
    const original = await loadVerifiedIssuerRequest(issuer, runtime.keyring)
    return { ...original.credentials }
  })
}
