import { describe, expect, it } from 'vitest'
import { target } from './value.js'
import { isProgramBindingError } from './errors.js'

describe('browser target navigation conformance', () => {
  it('preserves its current safe output and cross-package error identity', () => {
    expect(target('/shop/../checkout?gift=original#use')).toBe('/checkout?gift=original#use')
    expect(target('/products/café')).toBe('/products/caf%C3%A9')
    for (const path of ['/\ud800', '/%2f%2fhost', '/%255c/host', '//host', '/a/..//host', '/%zz']) {
      let error: unknown
      try { target(path) } catch (caught) { error = caught }
      expect(isProgramBindingError(error)).toBe(true)
    }
  })
})
