import { describe, expect, it } from 'vitest'
import { chooseRankFn } from './rank'

describe('chooseRankFn', () => {
  it('returns ts_rank_cd when cover density is enabled', () => {
    expect(chooseRankFn(true)).toBe('ts_rank_cd')
  })

  it('returns ts_rank when cover density is disabled', () => {
    expect(chooseRankFn(false)).toBe('ts_rank')
  })
})
