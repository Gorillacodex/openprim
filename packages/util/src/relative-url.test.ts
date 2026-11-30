import { describe, expect, it } from 'vitest'
import { normalizeRelativeUrl, RelativeUrlError, isRelativeUrlError } from './relative-url.js'

describe('same-origin relative navigation', () => {
  it.each([
    ['/', '/'], ['/checkout', '/checkout'], ['/shop/../checkout?operation=original#status', '/checkout?operation=original#status'],
    ['/products/café?q=small%20cup#choose', '/products/caf%C3%A9?q=small%20cup#choose'],
    ['/demo/pay/11111111-1111-4111-8111-111111111111', '/demo/pay/11111111-1111-4111-8111-111111111111'],
  ])('keeps a local normalized target %s', (input, output) => {
    expect(normalizeRelativeUrl(input)).toBe(output)
    expect(new URL(output, 'https://another-consumer.example').origin).toBe('https://another-consumer.example')
  })
  it.each([null, undefined, {}, [], '', ' ', ' /checkout', '/checkout ', 'checkout', '?next=/checkout', '#checkout',
    '//evil.example', '///evil.example', '/\\evil.example', '/%5cevil.example', '/%2f%2fevil.example', '/%252f%252fevil.example',
    '/a/..//evil.example', '/%2e%2e//evil.example', 'https://own.example/checkout', 'http://localhost/checkout',
    'javascript:alert(1)', 'data:text/html,private', '/private\nheader', '/%0d%0aHeader:value', '/%ZZ', '/%C0%AF', '/\ud800',
    '/' + 'x'.repeat(2048), '/%252525252525252f%252525252525252fevil.example',
  ])('rejects invalid target without echoing it: %j', input => {
    let error: unknown
    try { normalizeRelativeUrl(input) } catch (caught) { error = caught }
    expect(isRelativeUrlError(error)).toBe(true)
    expect(error).toMatchObject({ name: 'RelativeUrlError', code: 'INVALID_RELATIVE_URL', field: 'url', message: 'INVALID_RELATIVE_URL' })
  })
  it('has a structural safe error identity across installed copies', () => {
    const error = new RelativeUrlError()
    expect(isRelativeUrlError(error)).toBe(true)
    expect(isRelativeUrlError({ name: error.name, code: error.code, field: error.field, message: error.message })).toBe(true)
    expect(isRelativeUrlError({ name: error.name, code: error.code, field: 'url', message: 'private-input' })).toBe(false)
    expect(isRelativeUrlError({ name: error.name, code: 'OTHER', message: 'OTHER', field: 'url' })).toBe(false)
    expect(isRelativeUrlError(null)).toBe(false)
  })
})
