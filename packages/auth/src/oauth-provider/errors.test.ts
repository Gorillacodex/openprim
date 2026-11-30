import { describe, expect, it } from 'vitest'
import {
  isOAuthCodePrincipalMissingError,
  isOAuthProviderError,
} from './errors.js'

describe('OAuthCodePrincipalMissingError guards', () => {
  const matchingError = {
    name: 'OAuthCodePrincipalMissingError',
    code: 'OAUTH_CODE_PRINCIPAL_MISSING',
  }

  it('recognizes a structural principal-missing error', () => {
    expect(isOAuthCodePrincipalMissingError(matchingError)).toBe(true)
  })

  it.each([
    { ...matchingError, name: 'WrongError' },
    { ...matchingError, code: 'WRONG_CODE' },
  ])('rejects a structural error with the wrong name or code', (error) => {
    expect(isOAuthCodePrincipalMissingError(error)).toBe(false)
  })

  it('includes structural principal-missing errors in the provider error union', () => {
    expect(isOAuthProviderError(matchingError)).toBe(true)
  })

  it.each([
    { ...matchingError, name: 'WrongError' },
    { ...matchingError, code: 'WRONG_CODE' },
  ])('excludes principal-missing lookalikes from the provider error union', (error) => {
    expect(isOAuthProviderError(error)).toBe(false)
  })
})
