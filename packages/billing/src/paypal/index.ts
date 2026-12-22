import { assertPaypalPayout, payoutFetch, readPaypalPayout, submitPaypalPayout } from './payouts.js'
import type { PayoutOutcome, PayoutProvider, PayoutRequest } from '../payouts.js'
import { type PaypalSubscriptionStateInput, subscriptionFetch, subscriptionRequest, type PaypalSubscriptionCheckoutInput, type PaypalSubscriptionCheckout, type PaypalSubscriptionSnapshot, type PaypalSubscriptionRevisionInput, type PaypalSubscriptionRevision, type PaypalSubscriptionTransactionQuery, type PaypalSubscriptionTransaction } from './subscription-management.js'
import {
  idempotencyKey,
  type ChargeRequest,
  type ChargeResult,
  type PaymentProvider,
  type ProviderEvent,
  RefundFailedError,
  type RefundRequest,
  type RefundReconciliationRequest,
  type RefundReconciliationResult,
  type RefundResult,
} from '../index.js'
import type { SubscriptionProvider } from '../subscriptions/index.js'
import type { CreateSubscriptionInput, Subscription } from '../subscriptions/index.js'
import { PaypalClient } from './client.js'
import {
  extractApproveUrl,
  extractSettledCapture,
  normalizeMinorUnits,
  parsePositivePaypalMoney,
  type PaypalCreds,
  PaypalPayloadError,
} from './types.js'
import { parsePaypalWebhook } from './webhook.js'

export class PaypalProvider implements PaymentProvider, SubscriptionProvider, PayoutProvider {
  readonly provider = 'paypal'
  readonly emitsInvoiceOnCharge = false
  private readonly client: PaypalClient
  private subscriptionClient: PaypalClient | undefined
  private outgoingClient: PaypalClient | undefined

  constructor(private readonly creds: PaypalCreds) {
    this.client = new PaypalClient(creds)
  }

  private payoutClient(): PaypalClient {
    const base = this.creds.apiBaseUrl ?? 'https://api-m.paypal.com'
    return this.outgoingClient ??= new PaypalClient({ ...this.creds, fetch: payoutFetch(base, this.creds.fetch ?? fetch) })
  }

  checkPayout(input: PayoutRequest): void {
    assertPaypalPayout(input)
  }

  submitPayout(input: PayoutRequest): Promise<PayoutOutcome> {
    return submitPaypalPayout(this.payoutClient(), input)
  }

  readPayout(input: PayoutRequest, providerRef: string): Promise<PayoutOutcome> {
    return readPaypalPayout(this.payoutClient(), input, providerRef)
  }

  private managementClient(): PaypalClient {
    if (!this.subscriptionClient) {
      const base = this.creds.apiBaseUrl ?? 'https://api-m.paypal.com'
      this.subscriptionClient = new PaypalClient({ ...this.creds, fetch: subscriptionFetch(base, this.creds.fetch ?? fetch) })
    }
    return this.subscriptionClient
  }

  changeSubscriptionState(input: PaypalSubscriptionStateInput): Promise<void> {
    return subscriptionRequest(() => this.managementClient().changeSubscriptionState(input))
  }

  createSubscriptionCheckout(input: PaypalSubscriptionCheckoutInput): Promise<PaypalSubscriptionCheckout> {
    return subscriptionRequest(() => this.managementClient().createSubscriptionCheckout(input))
  }

  getSubscriptionCheckout(id: string): Promise<PaypalSubscriptionCheckout> {
    return subscriptionRequest(() => this.managementClient().getSubscriptionCheckout(id))
  }

  getSubscriptionSnapshot(id: string): Promise<PaypalSubscriptionSnapshot> {
    return subscriptionRequest(() => this.managementClient().getSubscriptionSnapshot(id))
  }

  reviseSubscription(input: PaypalSubscriptionRevisionInput): Promise<PaypalSubscriptionRevision> {
    return subscriptionRequest(() => this.managementClient().reviseSubscription(input))
  }

  listSubscriptionTransactions(input: PaypalSubscriptionTransactionQuery): Promise<readonly PaypalSubscriptionTransaction[]> {
    return subscriptionRequest(() => this.managementClient().listSubscriptionTransactions(input))
  }

  async charge(req: ChargeRequest): Promise<ChargeResult> {
    const order = await this.client.createOrder(req)
    const orderId =
      typeof order.id === 'string' && order.id.trim() !== '' ? order.id : req.chargeKey
    const settledCapture = extractSettledCapture(order)
    if (settledCapture) {
      return {
        kind: 'settled',
        chargeKey: req.chargeKey,
        providerRef: settledCapture.captureId,
        amount: normalizeMinorUnits(settledCapture.amountMinor),
        currency: settledCapture.currency,
      }
    }

    const approvalUrl = extractApproveUrl(order)
    if (!approvalUrl) {
      throw new PaypalPayloadError('PayPal order requires payer approval but no approve link was returned')
    }

    return {
      kind: 'requires_client_action',
      chargeKey: req.chargeKey,
      providerRef: orderId,
      clientSecret: approvalUrl,
    }
  }

  async refund(req: RefundRequest): Promise<RefundResult> {
    const refund = await this.client.refundCapture(req)
    const refused = refund.status === 'DENIED' || refund.status === 'FAILED' || refund.status === 'CANCELLED'
    // An unknown status may still move money.
    if (!refund.status || (refund.status !== 'COMPLETED' && !refused)) {
      return { kind: 'pending' }
    }

    const refundId = refund.id?.trim()
    if (!refundId) throw new PaypalPayloadError('PayPal refund response has no refund ID')
    // Completed, but the amount could not be read: reconcileRefund confirms it later.
    if (refund.status === 'COMPLETED' && !refund.amount) return { kind: 'pending' }
    if (refused) {
      throw new RefundFailedError({
        chargeKey: req.chargeKey,
        providerRef: refundId,
        status: refund.status,
      })
    }
    const { amountMinor, currency } = parsePositivePaypalMoney(refund.amount)
    const amount = normalizeMinorUnits(amountMinor)

    return {
      kind: 'refunded',
      refundKey: req.refundKey,
      chargeKey: req.chargeKey,
      providerRef: refundId,
      amount,
      currency,
    }
  }

  /** Looks up the refund made under `refundKey`. It only reads, and finds refunds sent by version 0.2.0 or later. */
  async reconcileRefund(
    req: RefundReconciliationRequest,
  ): Promise<RefundReconciliationResult> {
    if (req.amountMinor <= 0n || req.amountMinor > BigInt(Number.MAX_SAFE_INTEGER)) {
      return { kind: 'definite_failure', code: 'INVALID_AMOUNT' }
    }

    try {
      const refund = await this.client.findRefund(req.providerChargeId, req.refundKey)
      // No evidence is not proof of failure, so it never permits another refund.
      if (!refund) return { kind: 'pending_or_unknown' }
      const { amountMinor, currency } = parsePositivePaypalMoney(refund.amount)
      if (refund.status === 'PENDING') {
        return { kind: 'pending_or_unknown' }
      }
      if (refund.status === 'DENIED' || refund.status === 'FAILED' || refund.status === 'CANCELLED') {
        return { kind: 'definite_failure', code: refund.status }
      }
      if (refund.status !== 'COMPLETED' || !refund.id?.trim()) return { kind: 'pending_or_unknown' }
      if (amountMinor !== req.amountMinor || currency !== req.currency) {
        return { kind: 'pending_or_unknown' }
      }
      return {
        kind: 'confirmed',
        providerRefundId: refund.id.trim(),
        amountMinor,
        currency,
      }
    } catch {
      return { kind: 'pending_or_unknown' }
    }
  }

  /** @deprecated It SENDS a refund, whatever its name says. Call `refundSale`, once per refund. */
  async reconcileSaleRefund(req: RefundReconciliationRequest): Promise<RefundReconciliationResult> {
    return this.refundSale(req)
  }

  /**
   * Sends a refund of a recurring payment (PAYMENT.SALE.COMPLETED), never of a capture. PayPal repeats its answer for the same
   * `refundKey` only while it remembers the key, so do not call this again to find out what happened to a refund.
   */
  async refundSale(req: RefundReconciliationRequest): Promise<RefundReconciliationResult> {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(req.providerChargeId) || !/^[A-Za-z0-9._:-]{1,38}$/.test(req.refundKey)
      || !['USD', 'EUR', 'GBP', 'ILS', 'AUD', 'CAD'].includes(req.currency)
      || req.amountMinor <= 0n || req.amountMinor > BigInt(Number.MAX_SAFE_INTEGER))
      return { kind: 'definite_failure', code: 'INVALID_INPUT' }
    try {
      const refund = await this.client.refundSale(req)
      const state = refund.state ?? refund.status
      if (state === 'pending' || state === 'PENDING') return { kind: 'pending_or_unknown' }
      if (state === 'failed' || state === 'FAILED' || state === 'denied' || state === 'DENIED')
        return { kind: 'definite_failure', code: state.toUpperCase() }
      if (state !== 'completed' && state !== 'COMPLETED') return { kind: 'pending_or_unknown' }
      const { amountMinor, currency } = parsePositivePaypalMoney(refund.amount)
      if (amountMinor !== req.amountMinor || currency !== req.currency || !refund.id?.trim()
        || (refund.sale_id !== undefined && refund.sale_id !== req.providerChargeId))
        return { kind: 'pending_or_unknown' }
      return { kind: 'confirmed', providerRefundId: refund.id, amountMinor, currency }
    } catch {
      return { kind: 'pending_or_unknown' }
    }
  }

  async parseWebhook(raw: string, headers: Headers): Promise<ProviderEvent>
  async parseWebhook(headers: Headers, raw: string): Promise<ProviderEvent>
  async parseWebhook(
    rawOrHeaders: string | Headers,
    headersOrRaw: string | Headers,
  ): Promise<ProviderEvent> {
    const rawBody = typeof rawOrHeaders === 'string' ? rawOrHeaders : headersOrRaw
    const headers = rawOrHeaders instanceof Headers ? rawOrHeaders : headersOrRaw
    if (typeof rawBody !== 'string' || !(headers instanceof Headers)) {
      throw new PaypalPayloadError('PayPal parseWebhook requires a raw body string and Headers')
    }
    return parsePaypalWebhook(this.creds, rawBody, headers)
  }

  async createSubscription(input: CreateSubscriptionInput): Promise<Subscription> {
    return this.client.createSubscription(input)
  }

  async cancelSubscription(id: string): Promise<void> {
    await this.client.cancelSubscription(id)
  }

  async getSubscription(id: string): Promise<Subscription> {
    return this.client.getSubscription(id)
  }
}

export type {
  PaypalCapture,
  PaypalCreds,
  PaypalLink,
  PaypalMoney,
  PaypalOrder,
  PaypalRefund,
  PaypalSubscriptionRecord,
  PaypalWebhookEvent,
  PaypalWebhookHeaders,
} from './types.js'
export { PaypalApiError, PaypalPayloadError } from './types.js'

export { PaypalSubscriptionError, isPaypalSubscriptionError } from './subscription-management.js'
export type { PaypalSubscriptionStateInput, PaypalSubscriptionErrorCode, PaypalRecurringPrice, PaypalSubscriptionCheckoutInput, PaypalSubscriptionRevisionInput, PaypalSubscriptionMoney, PaypalSubscriptionSnapshot, PaypalSubscriptionCheckout, PaypalSubscriptionRevision, PaypalSubscriptionTransaction, PaypalSubscriptionTransactionQuery } from './subscription-management.js'
