import { beforeEach, describe, expect, it } from 'vitest'
import { _resetVelocityMap, isSecurityConfigurationError, runConfiguredSecurityPipeline, runSecurityPipeline,
  SecurityConfigurationError, type ConfiguredSecurityPipelineInput } from './index.js'

function request(): ConfiguredSecurityPipelineInput {
  return { ipHash: 'abcdef0123456789', country: 'US', userAgent: 'BrowserFixture', refererUrl: 'https://publisher.example/story',
    secFetch: { secFetchMode: 'navigate', secFetchDest: 'document', secFetchSite: 'cross-site' },
    settings: { brandKeywordBlocklist: [], disallowedRefererHosts: [], couponDomains: [], allowedCountries: ['US'] } }
}
beforeEach(() => _resetVelocityMap())
describe('explicit configured referral security policy', () => {
  it('uses only configured countries, with no Israel fallback or unknown-country allow', () => {
    expect(runConfiguredSecurityPipeline(request()).setCookie).toBe(true)
    const empty = request(); empty.settings.allowedCountries = []
    expect(runConfiguredSecurityPipeline(empty)).toMatchObject({ setCookie: false, codes: ['GEO_OUT_OF_RANGE'] })
    empty.country = 'IL'
    expect(runConfiguredSecurityPipeline(empty)).toMatchObject({ setCookie: false, codes: ['GEO_OUT_OF_RANGE'] })
    expect(runSecurityPipeline(empty).setCookie).toBe(true)
    const unknown = request(); unknown.country = ''
    expect(runConfiguredSecurityPipeline(unknown).setCookie).toBe(false)
  })
  it('keeps legacy coupon domains out of configured lists while preserving the old runner', () => {
    const input = request(); input.refererUrl = 'https://groupon.example.test/offers'
    expect(runConfiguredSecurityPipeline(input).setCookie).toBe(true)
    expect(runSecurityPipeline(input)).toMatchObject({ setCookie: false, codes: ['COUPON_POACHING'] })
    input.settings.couponDomains = ['groupon.example.test']
    expect(runConfiguredSecurityPipeline(input)).toMatchObject({ setCookie: false, codes: ['COUPON_POACHING'] })
  })
  it('keeps stuffing and known-host rejection active in the configured path', () => {
    const input = request(); input.secFetch.secFetchMode = 'cors'
    expect(runConfiguredSecurityPipeline(input)).toMatchObject({ setCookie: false })
    expect(runConfiguredSecurityPipeline(input).codes).toContain('COOKIE_STUFFING')
    const blocked = request(); blocked.settings.disallowedRefererHosts = ['publisher.example']
    expect(runConfiguredSecurityPipeline(blocked).setCookie).toBe(false)
  })
  it('rejects missing, unbounded and malformed configured policy through a structural error', () => {
    for (const patch of [{ allowedCountries: undefined }, { couponDomains: undefined },
      { allowedCountries: ['usa'] }, { couponDomains: Array(129).fill('example.com') }]) {
      expect(() => runConfiguredSecurityPipeline({ ...request(), settings: { ...request().settings, ...patch } } as unknown as ConfiguredSecurityPipelineInput))
        .toThrow(SecurityConfigurationError)
    }
    const error = new SecurityConfigurationError('allowedCountries')
    expect(isSecurityConfigurationError(error)).toBe(true)
    expect(isSecurityConfigurationError({ name: error.name, code: error.code, message: error.message, field: error.field })).toBe(true)
    expect(isSecurityConfigurationError(null)).toBe(false)
    expect(isSecurityConfigurationError({ name: error.name, code: 'OTHER' })).toBe(false)
  })
})
