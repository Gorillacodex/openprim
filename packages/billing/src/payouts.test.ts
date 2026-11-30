import { describe, expect, it } from 'vitest'
import { assertPayoutRequest, formatPayoutAmount, parsePayoutAmount, payoutRequestKey, isPayoutError, PayoutError } from './payouts.js'

describe('secaudit-reviewed-payout money contract', () => {
  it('uses one deterministic bounded provider key and rejects unsafe components', () => {
    expect(payoutRequestKey('6a293db4-c26e-444a-a421-c77817b1a2dd')).toBe('payout:6a293db4-c26e-444a-a421-c77817b1a2dd')
    for (const value of ['', 'a:b', 'with spaces', 'a'.repeat(37)]) expect(() => payoutRequestKey(value)).toThrow(PayoutError)
  })
  it('round trips exact amounts above Number precision without floats', () => {
    expect(formatPayoutAmount(9007199254740993n, 2)).toBe('90071992547409.93')
    expect(parsePayoutAmount('90071992547409.93', 2)).toBe(9007199254740993n)
    expect(formatPayoutAmount(0n, 2)).toBe('0.00')
    expect(formatPayoutAmount(123n, 0)).toBe('123')
    expect(parsePayoutAmount('1.1', 3)).toBe(1100n)
    for (const value of ['-1.00', '1.001', '01.00', '1e2', '1'.repeat(100_000)]) expect(() => parsePayoutAmount(value, 2)).toThrow(PayoutError)
    expect(() => formatPayoutAmount(9223372036854775808n, 2)).toThrow(PayoutError)
    expect(() => formatPayoutAmount(-1n, 2)).toThrow(PayoutError)
    expect(() => formatPayoutAmount(1n, 0.5)).toThrow(PayoutError)
  })
  it('validates every money-routing field before dispatch', () => {
    const input = { payoutId: 'p1', amountMinor: 100n, currency: 'USD', recipient: { kind: 'email' as const, id: 'member@example.test' } }
    expect(assertPayoutRequest(input)).toBeUndefined()
    for (const update of [{ amountMinor: 0n }, { amountMinor: -1n }, { currency: '' }, { currency: 'usd' }, { recipient: { kind: 'phone', id: '123' } }, { recipient: { kind: 'email', id: 'a\nb@example.test' } }]) {
      expect(() => assertPayoutRequest({ ...input, ...update } as typeof input)).toThrow(PayoutError)
    }
    expect(() => assertPayoutRequest(null as never)).toThrow(PayoutError)
  })
  it('identifies errors structurally across package copies without leaking data', () => {
    const error = new PayoutError('PAYOUT_INVALID_INPUT')
    expect(isPayoutError({ ...error, message: error.message })).toBe(true)
    expect(isPayoutError({ code: 'PAYOUT_INVALID_INPUT' })).toBe(false)
    expect(isPayoutError(null)).toBe(false)
    expect(error.message).toBe('PAYOUT_INVALID_INPUT')
  })
})
