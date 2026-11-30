import { describe, expect, it } from 'vitest'
import { createReceiptDocumentSpec } from './test-fixture.js'
import { validatePaymentEvidence } from './index.js'

describe('validatePaymentEvidence', () => {
  it.each([
    ['amountMinor', (spec: ReturnType<typeof createReceiptDocumentSpec>) => { spec.payments![0]!.amountMinor = 0n }],
    ['currency', (spec: ReturnType<typeof createReceiptDocumentSpec>) => { spec.payments![0]!.currency = 'EUR' }],
    ['date', (spec: ReturnType<typeof createReceiptDocumentSpec>) => { spec.payments![0]!.date = '04-09-2026' }],
  ] as const)('rejects an invalid payments[].%s field with a definitive typed error', (field, mutate) => {
    const spec = createReceiptDocumentSpec(`invalid-payment-${field}`)
    mutate(spec)

    const error = validatePaymentEvidence(spec)

    expect(error).toMatchObject({ code: 'PAYMENT_EVIDENCE_REQUIRED', issued: 'no' })
    expect(error?.message).toContain(`payments[].${field}`)
  })

  it('rejects an unsafe payment amount without converting it to Number', () => {
    const spec = createReceiptDocumentSpec('unsafe-payment-amount')
    spec.payments![0]!.amountMinor = BigInt(Number.MAX_SAFE_INTEGER) + 1n

    expect(validatePaymentEvidence(spec)).toEqual({
      code: 'PROVIDER_REJECTED',
      issued: 'no',
      message: 'payments[].amountMinor exceeds Number.MAX_SAFE_INTEGER minor units',
    })
  })
})
