import { describe, expect, it } from 'vitest'
import { countResult } from './count-result.js'
import { isFraudContextError } from './errors.js'

describe('fraud count result decoding', () => {
  it.each([[{ cnt: '3' }], [{ cnt: 3 }], [{ cnt: 3n }]])('accepts real direct aggregate rows: %o', row => {
    expect(countResult([row])).toBe(3)
  })
  it('accepts the existing driver wrapper including an actual zero', () => {
    expect(countResult({ rows: [{ cnt: '0' }] })).toBe(0)
    expect(countResult({ rows: [{ cnt: '3' }] })).toBe(3)
  })
  it.each([null, undefined, {}, [], { rows: [] }, [{ cnt: null }], [{ cnt: -1 }], [{ cnt: 0.5 }],
    [{ cnt: NaN }], [{ cnt: Infinity }], [{ cnt: '3junk' }], [{ cnt: '-1' }], [{ cnt: '9007199254740992' }],
    [{ cnt: 9007199254740992n }], [{ cnt: '1' }, { cnt: '2' }]].map(value => ({ value })))('rejects malformed evidence instead of reporting zero: %o', ({ value }) => {
    try { countResult(value); throw new Error('Malformed count unexpectedly accepted') }
    catch (error) { expect(isFraudContextError(error)).toBe(true) }
  })
})
