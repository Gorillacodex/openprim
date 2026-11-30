import Stripe from 'stripe'
import { describe, expect, it } from 'vitest'
import { readOriginalStripeCharge, StripeChargeReadError, isStripeChargeReadError,
  type StripeChargeReadInput } from './stripe.js'

const chargeKey = 'charge:11111111-1111-4111-8111-111111111111'
const request = (): StripeChargeReadInput => ({ chargeKey, providerRef: 'pi_original', amountMinor: 1100n, currency: 'USD', livemode: false })
function intent(extra: Record<string, unknown> = {}) {
  return { object: 'payment_intent', id: 'pi_original', metadata: { chargeKey, privateCustomerField: 'not-for-view' },
    amount: 1100, amount_received: 0, amount_capturable: 0, currency: 'usd', livemode: false,
    status: 'requires_payment_method', created: 1704067200, canceled_at: null, client_secret: 'pi_original_secret_private_fixture',
    customer: 'cus_private', payment_method: 'pm_private', ...extra }
}
const page = (data: unknown[], has_more = false) => ({ object: 'search_result', data, has_more, url: '/v1/payment_intents/search' })
type Reply = { body: unknown; status?: number } | (() => Promise<{ body: unknown; status?: number }>)
function sdk(replies: Reply[]) {
  const calls: { url: URL; method: string; body: unknown }[] = []
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input)); calls.push({ url, method: init?.method ?? 'GET', body: init?.body })
    expect(url.origin).toBe('https://api.stripe.com')
    expect(init?.method).toBe('GET'); expect(init?.body).toBeUndefined()
    const next = replies[calls.length - 1]
    if (!next) throw new Error('Unexpected extra provider request')
    const result = typeof next === 'function' ? await next() : next
    return new Response(JSON.stringify(result.body), { status: result.status ?? 200,
      headers: { 'content-type': 'application/json', 'request-id': 'req_offline_original' } })
  }
  const client = new Stripe('sk_test_offline_fixture', { httpClient: Stripe.createFetchHttpClient(fetcher), maxNetworkRetries: 0 })
  return { client, calls }
}

describe('read original Stripe charge through the actual SDK', () => {
  it('retrieves only the known original ID, validates its tuple and exposes no raw card/customer metadata', async () => {
    const source = sdk([{ body: intent() }, { body: intent() }])
    const result = await readOriginalStripeCharge(source.client, request())
    expect(result).toEqual({ kind: 'observed', chargeKey, providerRef: 'pi_original', amountMinor: 1100n,
      currency: 'USD', livemode: false, status: 'requires_payment_method', amountReceivedMinor: 0n, amountCapturableMinor: 0n,
      createdAt: new Date('2024-01-01T00:00:00.000Z'), cancelledAt: null, clientSecret: 'pi_original_secret_private_fixture' })
    expect(await readOriginalStripeCharge(source.client, request())).toEqual(result)
    expect(source.calls.map(call => call.url.pathname)).toEqual(['/v1/payment_intents/pi_original', '/v1/payment_intents/pi_original'])
    expect(source.calls.every(call => call.method === 'GET')).toBe(true)
    expect(result).not.toHaveProperty('metadata'); expect(result).not.toHaveProperty('customer'); expect(result).not.toHaveProperty('payment_method')
  })
  it('searches once for an unknown original ref, then retrieves current status rather than trusting stale search state', async () => {
    const source = sdk([{ body: page([intent({ status: 'requires_confirmation' })]) },
      { body: intent({ status: 'succeeded', amount_received: 1100 }) }])
    const result = await readOriginalStripeCharge(source.client, { ...request(), providerRef: null })
    expect(result).toMatchObject({ kind: 'observed', status: 'succeeded', amountReceivedMinor: 1100n, clientSecret: null })
    expect(source.calls).toHaveLength(2)
    expect(source.calls[0]!.url.pathname).toBe('/v1/payment_intents/search')
    expect(source.calls[0]!.url.searchParams.get('query')).toBe("metadata['chargeKey']:'" + chargeKey + "'")
    expect(source.calls[0]!.url.searchParams.get('limit')).toBe('2')
    expect(source.calls[1]!.url.pathname).toBe('/v1/payment_intents/pi_original')
    expect(result).not.toHaveProperty('settledAt'); expect(result).not.toHaveProperty('paidAt')
  })
  it('keeps a complete search miss and a recognized retrieve404 as not observed, never a create permission', async () => {
    const source = sdk([{ body: page([]) }, { status: 404, body: { error: { type: 'invalid_request_error', code: 'resource_missing', message: 'private provider missing' } } }])
    expect(await readOriginalStripeCharge(source.client, { ...request(), providerRef: null })).toEqual({ kind: 'not_observed' })
    expect(await readOriginalStripeCharge(source.client, request())).toEqual({ kind: 'not_observed' })
    expect(source.calls).toHaveLength(2)
    expect(source.calls.every(call => call.method === 'GET')).toBe(true)
  })
  it.each([
    page([intent(), intent({ id: 'pi_another' })]), page([intent()], true), page([], true),
  ])('rejects ambiguous/incomplete original search instead of picking a charge or scanning pages', async body => {
    const source = sdk([{ body }])
    await expect(readOriginalStripeCharge(source.client, { ...request(), providerRef: null })).rejects.toMatchObject({ code: 'STRIPE_CHARGE_READ_AMBIGUOUS' })
    expect(source.calls).toHaveLength(1)
  })
  it.each([
    { object: 'list', data: [], has_more: false }, { object: 'search_result', data: {}, has_more: false },
    { object: 'search_result', data: [null], has_more: false }, { object: 'search_result', data: [], has_more: 'no' },
    page([intent({ metadata: { chargeKey: 'other-original' } })]), page([intent({ amount: 1101 })]),
    page([intent({ currency: 'eur' })]), page([intent({ livemode: true })]), page([intent({ id: 'not-a-payment-intent' })]),
  ])('refuses malformed or contradictory discovery without another request', async body => {
    const source = sdk([{ body }])
    await expect(readOriginalStripeCharge(source.client, { ...request(), providerRef: null })).rejects.toMatchObject({ code: 'STRIPE_CHARGE_READ_INVALID' })
    expect(source.calls).toHaveLength(1)
  })
  it.each([
    { object: 'charge' }, { id: 'pi_foreign' }, { metadata: {} }, { metadata: { chargeKey: 'another-original' } },
    { amount: 1101 }, { amount: '1100' }, { amount_received: -1 }, { amount_capturable: 1101 },
    { currency: 'eur' }, { currency: 'USD' }, { livemode: true }, { livemode: 'false' },
    { status: 'future-status' }, { created: '1704067200' }, { created: 0 }, { created: 253402300800 },
    { status: 'succeeded', amount_received: 1099 }, { status: 'succeeded', amount_received: 1100, amount_capturable: 1 },
    { status: 'canceled', canceled_at: null }, { status: 'canceled', canceled_at: 1704067100 },
    { canceled_at: 1704067210 }, { client_secret: 'pi_other_secret_private' }, { client_secret: null },
  ])('rejects a counterfeit or inconsistent retrieved original %j', async extra => {
    const source = sdk([{ body: intent(extra) }])
    await expect(readOriginalStripeCharge(source.client, request())).rejects.toSatisfy((error: unknown) =>
      isStripeChargeReadError(error) && error.code === 'STRIPE_CHARGE_READ_INVALID' && !error.message.includes('private'))
    expect(source.calls).toHaveLength(1)
  })
  it.each([
    ['requires_confirmation', 0, null], ['requires_action', 0, null], ['processing', 0, null],
    ['requires_capture', 1100, null], ['canceled', 0, 1704067300],
  ])('preserves native non-paid status %s without inventing terminal evidence', async (status, capturable, canceledAt) => {
    const source = sdk([{ body: intent({ status, amount_capturable: capturable, canceled_at: canceledAt }) }])
    const result = await readOriginalStripeCharge(source.client, request())
    expect(result).toMatchObject({ kind: 'observed', status, amountReceivedMinor: 0n, amountCapturableMinor: BigInt(capturable as number) })
    if (result.kind !== 'observed') throw new Error('Expected a verified original observation')
    expect(result.clientSecret).toBe(status === 'requires_confirmation' || status === 'requires_action' ? 'pi_original_secret_private_fixture' : null)
    expect(result.cancelledAt).toEqual(canceledAt === null ? null : new Date(Number(canceledAt) * 1000))
  })
  it('copies the original caller input before provider await and never captures its changed fields', async () => {
    let resolve!: (value: { body: unknown }) => void
    const pendingReply = new Promise<{ body: unknown }>(finish => { resolve = finish })
    const source = sdk([() => pendingReply]), original = request()
    const pending = readOriginalStripeCharge(source.client, original)
    original.chargeKey = 'other'; original.providerRef = 'pi_other'; original.amountMinor = 1n; original.currency = 'EUR'; original.livemode = true
    resolve({ body: intent() })
    expect(await pending).toMatchObject({ kind: 'observed', chargeKey, providerRef: 'pi_original', amountMinor: 1100n, currency: 'USD', livemode: false })
  })
  it.each([
    { chargeKey: "quote'break" }, { chargeKey: 'bad\\key' }, { chargeKey: '' }, { chargeKey: 'x'.repeat(201) },
    { providerRef: 'ch_not_pi' }, { providerRef: undefined }, { amountMinor: 0n }, { amountMinor: -1n },
    { amountMinor: BigInt(Number.MAX_SAFE_INTEGER) + 1n }, { currency: 'usd' }, { livemode: undefined },
  ])('rejects invalid captured request before SDK effects', async extra => {
    const source = sdk([])
    await expect(readOriginalStripeCharge(source.client, { ...request(), ...extra } as StripeChargeReadInput)).rejects.toMatchObject({ code: 'STRIPE_CHARGE_READ_INPUT' })
    expect(source.calls).toHaveLength(0)
  })
  it('keeps SDK failures distinct from absence and exports structural redacted errors', async () => {
    const source = sdk([{ status: 401, body: { error: { type: 'authentication_error', message: 'private_sk_error' } } },
      { status: 503, body: { error: { type: 'api_error', message: 'private provider down' } } }])
    for (const input of [request(), { ...request(), providerRef: null }]) {
      await expect(readOriginalStripeCharge(source.client, input)).rejects.toMatchObject({ name: 'StripeChargeReadError', code: 'STRIPE_CHARGE_READ_UNAVAILABLE', message: 'STRIPE_CHARGE_READ_UNAVAILABLE' })
    }
    const error = new StripeChargeReadError('STRIPE_CHARGE_READ_INVALID')
    expect(isStripeChargeReadError(error)).toBe(true)
    expect(isStripeChargeReadError({ name: error.name, code: error.code, message: error.message })).toBe(true)
    expect(isStripeChargeReadError({ name: error.name, code: error.code, message: 'private-response' })).toBe(false)
    expect(isStripeChargeReadError(null)).toBe(false)
  })
})
