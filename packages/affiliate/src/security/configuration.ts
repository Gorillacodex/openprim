import type { SecurityPipelineInput } from './index.js'

export interface ConfiguredSecurityPipelineInput extends SecurityPipelineInput {
  settings: SecurityPipelineInput['settings'] & { couponDomains: string[]; allowedCountries: string[] }
}
export class SecurityConfigurationError extends Error {
  override readonly name = 'SecurityConfigurationError'
  readonly code = 'SECURITY_CONFIGURATION_INVALID'
  constructor(readonly field: string) { super(`Invalid security configuration: ${field}`) }
}
export function isSecurityConfigurationError(error: unknown): error is SecurityConfigurationError {
  if (!error || typeof error !== 'object') return false
  const value = error as Record<string, unknown>
  return value.name === 'SecurityConfigurationError' && value.code === 'SECURITY_CONFIGURATION_INVALID'
    && typeof value.message === 'string' && typeof value.field === 'string'
}
function text(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || value.length > max || /[\x00-\x1f\x7f]/.test(value)) throw new SecurityConfigurationError(field)
  return value
}
function list(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.length > 128) throw new SecurityConfigurationError(field)
  return value.map(item => {
    const entry = text(item, field, 200)
    if (!entry.length || entry.trim() !== entry) throw new SecurityConfigurationError(field)
    return entry
  })
}
function header(value: unknown, field: string): string | null { return value === null ? null : text(value, field, 32) }
export function snapshotSecurityConfiguration(input: ConfiguredSecurityPipelineInput): ConfiguredSecurityPipelineInput {
  if (!input || typeof input !== 'object' || !input.settings || !input.secFetch) throw new SecurityConfigurationError('input')
  const allowedCountries = list(input.settings.allowedCountries, 'allowedCountries')
  if (allowedCountries.some(country => !/^[A-Z]{2}$/.test(country))) throw new SecurityConfigurationError('allowedCountries')
  const country = text(input.country, 'country', 2)
  if (country && !/^[A-Z]{2}$/.test(country)) throw new SecurityConfigurationError('country')
  const ipHash = text(input.ipHash, 'ipHash', 16)
  if (!/^[a-f0-9]{16}$/.test(ipHash)) throw new SecurityConfigurationError('ipHash')
  return { ipHash, country, userAgent: text(input.userAgent, 'userAgent', 2048), refererUrl: text(input.refererUrl, 'refererUrl', 2048),
    secFetch: { secFetchMode: header(input.secFetch.secFetchMode, 'secFetchMode'),
      secFetchDest: header(input.secFetch.secFetchDest, 'secFetchDest'), secFetchSite: header(input.secFetch.secFetchSite, 'secFetchSite') },
    settings: { allowedCountries, couponDomains: list(input.settings.couponDomains, 'couponDomains'),
      brandKeywordBlocklist: list(input.settings.brandKeywordBlocklist, 'brandKeywordBlocklist'),
      disallowedRefererHosts: list(input.settings.disallowedRefererHosts, 'disallowedRefererHosts') } }
}
