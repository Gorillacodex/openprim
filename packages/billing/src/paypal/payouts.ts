import { assertPayoutRequest, formatPayoutAmount, parsePayoutAmount, payoutRequestKey, PayoutError, type PayoutOutcome, type PayoutRequest } from '../payouts.js'
import type { PaypalClient } from './client.js'
import { PaypalApiError } from './types.js'
import { isOutboundFetchError, outboundFetch, readBoundedBytes, remainingMs } from '@openprim/util/outbound-fetch'

/** Statuses whose response has no body (a Response for them must be built with a null body). */
const NULL_BODY = new Set([101, 103, 204, 205, 304])

const CURRENCIES = new Set(['AUD', 'BRL', 'CAD', 'CHF', 'CZK', 'DKK', 'EUR', 'GBP', 'HKD', 'ILS', 'MXN', 'MYR', 'NOK', 'NZD', 'PHP', 'PLN', 'SEK', 'SGD', 'THB', 'USD'])
const REJECTED = new Set(['VALIDATION_ERROR', 'SENDER_EMAIL_UNCONFIRMED', 'AUTHORIZATION_ERROR', 'PERMISSION_DENIED', 'NOT_AUTHORIZED', 'INSUFFICIENT_FUNDS'])
const TERMINAL = new Set(['FAILED', 'RETURNED', 'REFUNDED', 'DENIED', 'CANCELED', 'CANCELLED'])
const PENDING = new Set(['PENDING', 'UNCLAIMED', 'ONHOLD', 'HELD', 'BLOCKED', 'PROCESSING'])
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PayoutError('PAYOUT_INVALID_RESPONSE')
  return value as Record<string, unknown>
}
function reference(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9]{5,64}$/.test(value)) throw new PayoutError('PAYOUT_INVALID_INPUT')
  return value
}
export function assertPaypalPayout(input: PayoutRequest): void {
  assertPayoutRequest(input)
  if (!CURRENCIES.has(input.currency)) throw new PayoutError('PAYOUT_UNSUPPORTED_CURRENCY')
  if (input.recipient.kind === 'account' && !/^[A-Z0-9]{13}$/.test(input.recipient.id)) throw new PayoutError('PAYOUT_UNSUPPORTED_RECIPIENT')
}
function recipientType(input: PayoutRequest): 'EMAIL' | 'PAYPAL_ID' {
  return input.recipient.kind === 'email' ? 'EMAIL' : 'PAYPAL_ID'
}
function matchingHeader(body: Record<string, unknown>, input: PayoutRequest, expectedRef: string): void {
  const header = record(body.batch_header)
  if (header.payout_batch_id !== expectedRef || record(header.sender_batch_header).sender_batch_id !== payoutRequestKey(input.payoutId)) throw new PayoutError('PAYOUT_INVALID_RESPONSE')
}

export async function submitPaypalPayout(client: PaypalClient, input: PayoutRequest): Promise<PayoutOutcome> {
  assertPaypalPayout(input)
  const key = payoutRequestKey(input.payoutId)
  let providerRef: string | undefined
  try {
    const body = record(await client.createPayout({
      sender_batch_header: { sender_batch_id: key },
      items: [{ recipient_type: recipientType(input), receiver: input.recipient.id, sender_item_id: key,
        amount: { value: formatPayoutAmount(input.amountMinor, 2), currency: input.currency } }],
    }, key))
    providerRef = reference(record(body.batch_header).payout_batch_id)
    matchingHeader(body, input, providerRef)
    // Even batch SUCCESS is merely acceptance until the exact item's outcome is read.
    return { status: 'submitted', providerRef }
  } catch (error) {
    if (error instanceof PaypalApiError && error.status >= 400 && error.status < 500) {
      const body = error.body
      if (error.path === '/v1/oauth2/token' || (body && typeof body === 'object' && 'name' in body && typeof body.name === 'string' && REJECTED.has(body.name))) {
        return { status: 'failed', code: 'PAYPAL_PAYOUT_REJECTED' }
      }
    }
    return { status: 'unknown', code: 'PAYPAL_PAYOUT_UNCERTAIN', ...(providerRef ? { providerRef } : {}) }
  }
}

export async function readPaypalPayout(client: PaypalClient, input: PayoutRequest, providerRef: string): Promise<PayoutOutcome> {
  assertPaypalPayout(input)
  reference(providerRef)
  try {
    const body = record(await client.getPayout(providerRef))
    matchingHeader(body, input, providerRef)
    if (!Array.isArray(body.items) || body.items.length !== 1 || (body.total_items !== undefined && body.total_items !== 1)
      || (body.total_pages !== undefined && body.total_pages !== 1)) throw new PayoutError('PAYOUT_INVALID_RESPONSE')
    const item = record(body.items[0]), detail = record(item.payout_item), amount = record(detail.amount)
    const receiver = detail.receiver
    const sameRecipient = typeof receiver === 'string' && (input.recipient.kind === 'email'
      ? receiver.toLowerCase() === input.recipient.id.toLowerCase() : receiver === input.recipient.id)
    if ((item.payout_batch_id !== undefined && item.payout_batch_id !== providerRef)
      || detail.sender_item_id !== payoutRequestKey(input.payoutId) || detail.recipient_type !== recipientType(input)
      || !sameRecipient || amount.currency !== input.currency || typeof amount.value !== 'string'
      || parsePayoutAmount(amount.value, 2) !== input.amountMinor) throw new PayoutError('PAYOUT_INVALID_RESPONSE')
    if (item.transaction_status === 'SUCCESS') return { status: 'paid', providerRef }
    if (typeof item.transaction_status === 'string' && TERMINAL.has(item.transaction_status)) return { status: 'failed', providerRef, code: item.transaction_status }
    if (typeof item.transaction_status === 'string' && PENDING.has(item.transaction_status)) return { status: 'pending', providerRef, code: item.transaction_status }
    return { status: 'unknown', providerRef, code: 'PAYPAL_PAYOUT_UNKNOWN_STATUS' }
  } catch {
    return { status: 'unknown', providerRef, code: 'PAYPAL_PAYOUT_READ_UNCERTAIN' }
  }
}

/** Constrain payout credentials to PayPal origins, bounded requests and no redirects. */
export function payoutFetch(base: string, fetcher: typeof fetch): typeof fetch {
  if (!['https://api-m.paypal.com', 'https://api-m.sandbox.paypal.com'].includes(base)) throw new PayoutError('PAYOUT_INVALID_INPUT')
  return async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (url.origin !== base || url.username || url.password) throw new PayoutError('PAYOUT_INVALID_INPUT')
    // @openprim/util/outbound-fetch: redirect 'manual' (Workers refuse 'error'); a redirect is never followed with the token.
    // The request's deadline ends when the answer arrives; the body is read here within the rest of the budget, so the client's
    // own reads of it never wait on the network.
    const started = Date.now()
    try {
      const response = await outboundFetch(input, init, { fetch: fetcher, timeoutMs: 15_000 })
      const body = NULL_BODY.has(response.status) ? null : await readBoundedBytes(response, { timeoutMs: remainingMs(started, 15_000) })
      return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
    } catch (error) {
      if (isOutboundFetchError(error) && error.code === 'redirect') throw new PayoutError('PAYOUT_INVALID_RESPONSE')
      throw isOutboundFetchError(error) && error.cause !== undefined ? error.cause : error
    }
  }
}
