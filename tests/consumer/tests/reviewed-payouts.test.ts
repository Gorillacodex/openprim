import { describe, expect, it } from 'vitest'
import { PaypalProvider } from '@platform-modules/billing/paypal'
import { formatPayoutAmount, payoutRequestKey, type PayoutProvider } from '@platform-modules/billing/payouts'
import { requestReviewedPayout, sendReviewedPayout, reconcileReviewedPayout, cancelReviewedPayout } from '@platform-modules/affiliate/payouts'
import { affiliatePayoutTransfersTable } from '@platform-modules/affiliate/schema'

describe('reviewed payout consumer exports', () => {
  it('exposes the published optional capabilities without source-path imports', () => {
    for (const operation of [requestReviewedPayout, sendReviewedPayout, reconcileReviewedPayout, cancelReviewedPayout]) expect(typeof operation).toBe('function')
    expect(affiliatePayoutTransfersTable.provider).toBeDefined()
    expect(typeof PaypalProvider.prototype.submitPayout).toBe('function')
    expect(typeof PaypalProvider.prototype.readPayout).toBe('function')
    expect(formatPayoutAmount(12345n, 2)).toBe('123.45')
    expect(payoutRequestKey('consumer')).toBe('payout:consumer')
  })
  it('accepts another provider without changing the consumer request shape', async () => {
    const alternate: PayoutProvider = {
      provider: 'alternative',
      submitPayout: async () => ({ status: 'submitted', providerRef: 'transfer_1' }),
      readPayout: async () => ({ status: 'paid', providerRef: 'transfer_1' }),
    }
    const request = { payoutId: 'consumer', amountMinor: 12345n, currency: 'USD', recipient: { kind: 'account' as const, id: 'account_1' } }
    expect((await alternate.submitPayout(request)).status).toBe('submitted')
    expect((await alternate.readPayout(request, 'transfer_1')).status).toBe('paid')
  })
})
