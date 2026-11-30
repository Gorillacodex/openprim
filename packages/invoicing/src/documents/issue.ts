import type { TransactionalDatabase } from '@platform-modules/db'
import { issueInvoice } from '../index.js'
import type { InvoiceError } from '../errors.js'
import type { InvoiceIssuerScope } from '../issuers/types.js'
import { scope as copyScope } from '../issuers/validate.js'
import { byId as issuerById } from '../issuers/rows.js'
import { InvoiceDocumentError, safely } from './errors.js'
import { header, originalInput, view } from './rows.js'
import { documentKey } from './keys.js'
import { captureRuntime, credentialsForDocument } from './runtime.js'
import type { InvoiceDocumentsSchema } from './schema.js'
import type { InvoiceDocumentRuntime, IssuePreparedInvoiceResult } from './types.js'
import * as v from './validate.js'

/** The original issuance protocol still owns every atomic claim and provider-called marker. */
export async function issuePreparedInvoiceDocument<S extends InvoiceDocumentsSchema>(db: TransactionalDatabase<S>, scopeValue: InvoiceIssuerScope,
  runtimeValue: InvoiceDocumentRuntime, idValue: string): Promise<IssuePreparedInvoiceResult> {
  const scope = copyScope(scopeValue), runtime = captureRuntime(runtimeValue), id = v.uuid(idValue, 'id')
  return safely(async () => {
    const row = await header(db, scope, id)
    if (!row) throw new InvoiceDocumentError('INVOICE_DOCUMENT_NOT_FOUND')
    const issuer = await issuerById(db, scope, row.issuerId)
    if (!issuer) throw new InvoiceDocumentError('INVOICE_DOCUMENT_NOT_FOUND')
    if (issuer.provider !== runtime.provider.name) throw new InvoiceDocumentError('INVOICE_DOCUMENT_CONFLICT')
    const input = await originalInput(db, row), current = await view(db, row)
    if (current.state === 'issued') return { document: current, error: null }
    if (current.state === 'reconciliation_required') return { document: current,
      error: { code: 'RECONCILE_REQUIRED', issued: 'unknown', message: 'RECONCILE_REQUIRED' } }
    const response = await issueInvoice(db, { async issue(_unused, spec) {
      let credentials: Record<string,string>
      try { credentials = await credentialsForDocument(db, scope, runtime, row, true) }
      catch { throw { code: 'CREDENTIAL_INVALID', issued: 'no', message: 'CREDENTIAL_INVALID' } satisfies InvoiceError }
      // Only provider-local copies leave this module. A failure after invocation remains unknown.
      try {
        const result = await runtime.provider.adapter.issue({ ...credentials }, structuredClone(spec))
        return v.result(result)
      } catch { throw { code: 'PROVIDER_REJECTED', issued: 'unknown', message: 'PROVIDER_REJECTED' } satisfies InvoiceError }
    } }, null, v.providerSpec(input, documentKey(id)))
    const document = await view(db, row)
    return { document, error: response.ok ? null : { code: response.error.code,
      message: response.error.code, issued: response.error.issued ?? 'unknown' } }
  })
}
