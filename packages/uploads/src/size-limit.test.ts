import { describe, expect, it } from 'vitest'
import { assertSizeLimit, SizeLimitExceededError } from './size-limit'

describe('@openprim/uploads/size-limit', () => {
  it('does not throw at or under the cap', () => {
    expect(() => assertSizeLimit(100, 100)).not.toThrow()
    expect(() => assertSizeLimit(99, 100)).not.toThrow()
  })

  it('throws for a size that is negative or no number', () => {
    for (const bytes of [-1, -1e12, Number.NaN]) expect(() => assertSizeLimit(bytes, 100)).toThrow(SizeLimitExceededError)
  })

  it('throws over the cap', () => {
    expect(() => assertSizeLimit(101, 100)).toThrow(SizeLimitExceededError)
  })
})
