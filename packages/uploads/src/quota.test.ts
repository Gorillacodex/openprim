import { describe, expect, it } from 'vitest'
import { checkStorageQuota } from './quota'

describe('@openprim/uploads/quota', () => {
  it('returns true under the limit', () => {
    expect(checkStorageQuota(50, 40, 100)).toBe(true)
  })

  it('returns true exactly at the limit', () => {
    expect(checkStorageQuota(60, 40, 100)).toBe(true)
  })

  it('refuses a size that is negative or no number, also for a user over the limit', () => {
    for (const requested of [-1, -1e12, Number.NaN, -Infinity]) expect(checkStorageQuota(150, requested, 100)).toBe(false)
  })

  it('returns false over the limit', () => {
    expect(checkStorageQuota(70, 40, 100)).toBe(false)
  })
})
