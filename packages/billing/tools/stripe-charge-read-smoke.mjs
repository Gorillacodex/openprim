import assert from 'node:assert/strict'
import Stripe from 'stripe'
import { readOriginalStripeCharge, isStripeChargeReadError } from '@platform-modules/billing/stripe'

const original = { chargeKey: 'charge:11111111-1111-4111-8111-111111111111', providerRef: null,
  amountMinor: 7300n, currency: 'EUR', livemode: false }
const pending = { object: 'payment_intent', id: 'pi_original_sdk', metadata: { chargeKey: original.chargeKey },
  amount: 7300, currency: 'eur', livemode: false, created: 1704067200, canceled_at: null,
  amount_received: 0, amount_capturable: 0, status: 'requires_action', client_secret: 'pi_original_sdk_secret_offline_only' }
const calls = []
let found = false, paid = false, ambiguous = false
const fetcher = async (input, init) => {
  const url = new URL(String(input))
  assert.equal(url.origin, 'https://api.stripe.com'); assert.equal(init.method, 'GET'); assert.equal(init.body, undefined)
  calls.push(url.pathname)
  let value
  if (url.pathname === '/v1/payment_intents/search') {
    assert.equal(url.searchParams.get('query'), "metadata['chargeKey']:'" + original.chargeKey + "'")
    assert.equal(url.searchParams.get('limit'), '2')
    value = { object: 'search_result', data: found ? [pending] : [], has_more: ambiguous, url: url.pathname }
  } else {
    assert.equal(url.pathname, '/v1/payment_intents/' + pending.id)
    value = { ...pending, status: paid ? 'succeeded' : pending.status, amount_received: paid ? 7300 : 0 }
  }
  return new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json', 'request-id': 'req_original_read_fixture' } })
}
const client = new Stripe('sk_test_offline_fixture', { httpClient: Stripe.createFetchHttpClient(fetcher), maxNetworkRetries: 0 })
assert.deepEqual(await readOriginalStripeCharge(client, original), { kind: 'not_observed' })
assert.equal(calls.length, 1)
found = true
const actionable = await readOriginalStripeCharge(client, original)
assert.equal(actionable.kind, 'observed'); assert.equal(actionable.status, 'requires_action')
assert.equal(actionable.clientSecret, pending.client_secret)
assert.equal(calls.length, 3)
paid = true
const settled = await readOriginalStripeCharge(client, { ...original, providerRef: pending.id })
assert.equal(settled.kind, 'observed'); assert.equal(settled.status, 'succeeded')
assert.equal(settled.amountReceivedMinor, original.amountMinor); assert.equal(settled.clientSecret, null)
assert.ok(settled.createdAt instanceof Date); assert.equal('paidAt' in settled, false); assert.equal('settledAt' in settled, false)
assert.equal('metadata' in settled, false); assert.equal('customer' in settled, false)
ambiguous = true
await assert.rejects(readOriginalStripeCharge(client, original), error => isStripeChargeReadError(error) && error.code === 'STRIPE_CHARGE_READ_AMBIGUOUS')
assert.equal(calls.length, 5)
assert.deepEqual(calls, ['/v1/payment_intents/search', '/v1/payment_intents/search', '/v1/payment_intents/pi_original_sdk',
  '/v1/payment_intents/pi_original_sdk', '/v1/payment_intents/search'])
console.log('SMOKE PASS: original Stripe charge public observation with actual offline SDK, bounded search then current retrieval, redacted status facts, no inferred settlement time and zero upstream writes; not live sandbox acceptance')
