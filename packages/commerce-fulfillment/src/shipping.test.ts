import { describe, expect, it } from 'vitest'
import { quoteShipping, ShippingQuoteError, isShippingQuoteError, type ShippingGroup, type ShippingService } from './shipping.js'

const seller = '11111111-1111-4111-8111-111111111111'
const other = '22222222-2222-4222-8222-222222222222'
const maximum = 9_223_372_036_854_775_807n
function service(patch: Partial<ShippingService> = {}): ShippingService {
  return { id: 'standard', method: 'delivery', vendorId: seller, currency: 'USD', priceMode: 'exclusive', amountMinor: 499n, freeThresholdMinor: 5000n, countries: ['US'], ...patch }
}
function group(patch: Partial<ShippingGroup> = {}): ShippingGroup {
  return { id: 'parcel', vendorId: seller, qualifyingSubtotalMinor: 2500n, selectedServiceId: 'standard', destinationCountry: 'US', services: [service()], ...patch }
}
const quote = (groups: readonly ShippingGroup[], currency = 'USD') => quoteShipping({ currency, groups })

function fails(groups: readonly ShippingGroup[], code: string) {
  try { quote(groups); throw new Error('Expected quote to reject') }
  catch (error) { expect(isShippingQuoteError(error)).toBe(true); expect(error).toMatchObject({ code }) }
}

describe('configured shipping quotes', () => {
  it('selects explicit seller services and applies threshold only at or above the boundary', () => {
    const result = quote([group(), group({ id: 'free', qualifyingSubtotalMinor: 5000n }), group({ id: 'below', qualifyingSubtotalMinor: 4999n })])
    expect(result).toEqual({ currency: 'USD', totalMinor: 998n, lines: [
      { groupId: 'parcel', vendorId: seller, serviceId: 'standard', method: 'delivery', currency: 'USD', priceMode: 'exclusive', amountMinor: 499n },
      { groupId: 'free', vendorId: seller, serviceId: 'standard', method: 'delivery', currency: 'USD', priceMode: 'exclusive', amountMinor: 0n },
      { groupId: 'below', vendorId: seller, serviceId: 'standard', method: 'delivery', currency: 'USD', priceMode: 'exclusive', amountMinor: 499n },
    ] })
  })

  it('does not switch to pickup unless selected and retains the selected location and pricing mode', () => {
    const pickup = service({ id: 'collect', method: 'pickup', pickupLocationId: 'counter_2', amountMinor: 0n, freeThresholdMinor: null, priceMode: 'inclusive' })
    const services = [pickup, service()]
    expect(quote([group({ services })]).lines[0]).toMatchObject({ serviceId: 'standard', method: 'delivery', amountMinor: 499n })
    expect(quote([group({ services, selectedServiceId: 'collect' })]).lines[0]).toMatchObject({ method: 'pickup', pickupLocationId: 'counter_2', amountMinor: 0n, priceMode: 'inclusive' })
  })

  it('supports independent explicit currencies and a platform-owned seller without home-market defaults', () => {
    const foreign = service({ currency: 'JPY', countries: ['JP'], amountMinor: 123n, freeThresholdMinor: null, vendorId: null, priceMode: 'inclusive' })
    expect(quote([group({ services: [foreign], vendorId: null, destinationCountry: 'JP' })], 'JPY')).toMatchObject({ currency: 'JPY', totalMinor: 123n })
    expect(quote([], 'EUR')).toEqual({ currency: 'EUR', lines: [], totalMinor: 0n })
  })

  it('rejects selection, currency, vendor and unsupported destination mismatches instead of falling back', () => {
    fails([group({ selectedServiceId: 'missing' })], 'SHIPPING_SERVICE_UNAVAILABLE')
    fails([group({ destinationCountry: 'CA' })], 'SHIPPING_DESTINATION_UNSUPPORTED')
    fails([group({ services: [service({ vendorId: other })] })], 'SHIPPING_SERVICE_UNAVAILABLE')
    fails([group({ services: [service({ currency: 'EUR' })] })], 'SHIPPING_SERVICE_UNAVAILABLE')
  })

  it('rejects duplicate or malformed inputs across all configured services, including an unselected one', () => {
    fails([group(), group()], 'SHIPPING_INVALID_INPUT')
    fails([group({ services: [service(), service()] })], 'SHIPPING_INVALID_INPUT')
    fails([group({ services: [service(), service({ id: 'unused', amountMinor: -1n })] })], 'SHIPPING_INVALID_INPUT')
    for (const value of ['', ' whitespace ', 'x'.repeat(129)]) fails([group({ id: value })], 'SHIPPING_INVALID_INPUT')
    fails([group({ vendorId: 'invalid' })], 'SHIPPING_INVALID_INPUT')
    fails([group({ services: [service({ countries: [] })] })], 'SHIPPING_INVALID_INPUT')
    fails([group({ services: [service({ countries: ['US', 'US'] })] })], 'SHIPPING_INVALID_INPUT')
    fails([group({ destinationCountry: 'us' })], 'SHIPPING_INVALID_INPUT')
    fails([group({ services: [service({ method: 'pickup' })] })], 'SHIPPING_INVALID_INPUT')
    fails([group({ services: [service({ pickupLocationId: 'not-delivery' })] })], 'SHIPPING_INVALID_INPUT')
    fails([group({ services: [service({ priceMode: 'tax-exempt' as ShippingService['priceMode'] })] })], 'SHIPPING_INVALID_INPUT')
    fails([group({ services: [service({ method: 'other' as ShippingService['method'] })] })], 'SHIPPING_INVALID_INPUT')
    fails([group({ services: [service({ currency: 'usd' })] })], 'SHIPPING_INVALID_INPUT')
  })

  it('bounds every money input and sums exactly without coercing unsafe numbers', () => {
    expect(quote([group({ services: [service({ amountMinor: maximum, freeThresholdMinor: null })] })]).totalMinor).toBe(maximum)
    fails([group({ qualifyingSubtotalMinor: -1n })], 'SHIPPING_INVALID_INPUT')
    fails([group({ qualifyingSubtotalMinor: maximum + 1n })], 'SHIPPING_INVALID_INPUT')
    fails([group({ services: [service({ amountMinor: 1 as unknown as bigint })] })], 'SHIPPING_INVALID_INPUT')
    fails([group({ services: [service({ freeThresholdMinor: -1n })] })], 'SHIPPING_INVALID_INPUT')
    fails([group({ services: [service({ amountMinor: maximum, freeThresholdMinor: null })] }), group({ id: 'overflow' })], 'SHIPPING_AMOUNT_OVERFLOW')
  })

  it('rejects oversized lists explicitly and never truncates groups or service choices', () => {
    fails(Array.from({ length: 129 }, (_, i) => group({ id: `group_${i}` })), 'SHIPPING_INVALID_INPUT')
    fails([group({ services: Array.from({ length: 65 }, (_, i) => service({ id: `service_${i}` })) })], 'SHIPPING_INVALID_INPUT')
  })

  it('does not mutate inputs or leak unlisted configuration fields', () => {
    const services = Object.freeze([Object.freeze(service({ countries: Object.freeze(['US']) }))])
    const input = Object.freeze(group({ services }))
    const before = structuredClone(input)
    quote(Object.freeze([input]))
    expect(input).toEqual(before)
    const withExtra = { ...service(), privateKey: 'fixture-only-not-a-credential' }
    expect(JSON.stringify(quote([group({ services: [withExtra] })]).lines, (_, value) => typeof value === 'bigint' ? String(value) : value)).not.toContain('privateKey')
  })

  it('exposes stable typed errors with structural identity and no raw input payload', () => {
    const error = new ShippingQuoteError('SHIPPING_INVALID_INPUT', 'currency')
    expect(isShippingQuoteError(error)).toBe(true)
    expect(isShippingQuoteError({ name: error.name, code: error.code, message: error.message, field: error.field })).toBe(true)
    expect(isShippingQuoteError({ name: error.name, code: 'not-a-code', message: 'no' })).toBe(false)
    expect(isShippingQuoteError(new Error('other'))).toBe(false)
    expect(isShippingQuoteError(null)).toBe(false)
    expect(() => quoteShipping(null as unknown as Parameters<typeof quoteShipping>[0])).toThrow(ShippingQuoteError)
  })
})
