import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { sql } from 'drizzle-orm'
import { issueInvoice } from './index.js'
import { createTestDb, createDocumentSpec, createInvoiceResult } from './test-fixture.js'
import type { InvoiceDocumentResult } from './types.js'
let fixture: Awaited<ReturnType<typeof createTestDb>>
beforeAll(async () => { fixture = await createTestDb() })
afterAll(async () => { await fixture?.close() })
describe('late original invoice result after read-only recovery', () => {
  it('does not overwrite the already-recorded original recovery receipt', async () => {
    const spec = createDocumentSpec()
    let started: (() => void) | undefined, finish: ((result: InvoiceDocumentResult) => void) | undefined
    const entered = new Promise<void>(resolve => { started = resolve })
    const response = new Promise<InvoiceDocumentResult>(resolve => { finish = resolve })
    const provider = { issue: vi.fn(async () => { started!(); return response }) }
    const pending = issueInvoice(fixture.db, provider, {}, spec)
    await entered
    const recovered = createInvoiceResult('recovered')
    await fixture.db.execute(sql`UPDATE invoice_document SET document_id=${recovered.documentId},
      document_number=${recovered.documentNumber}, document_url=${recovered.documentUrl}
      WHERE idempotency_key=${spec.idempotencyKey} AND provider_called_at IS NOT NULL`)
    finish!(createInvoiceResult('late-conflicting-response'))
    const original = await pending
    expect(original.ok).toBe(false)
    expect(await issueInvoice(fixture.db, provider, {}, spec)).toEqual({ ok: true, result: recovered })
    expect(provider.issue).toHaveBeenCalledTimes(1)
  })
})
