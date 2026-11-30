import { describe, expect, it } from 'vitest'
import * as radix from './radix'
import * as astryx from './astryx'
import type { ISODateString } from './astryx'

const dateSample: ISODateString = '2026-09-19'

describe('ui-primitives engine capabilities', () => {
  it('exposes the existing platform primitive suite through /radix', () => {
    expect(radix.Button).toBeDefined()
    expect(radix.Input).toBeDefined()
    expect(radix.Select).toBeDefined()
    expect(radix.Dialog).toBeDefined()
  })

  it('preserves representative Astryx exports through /astryx', () => {
    expect(astryx.Button).toBeDefined()
    expect(astryx.TextInput).toBeDefined()
    expect(astryx.Selector).toBeDefined()
    expect(astryx.Card).toBeDefined()
    expect(astryx.Table).toBeDefined()
    expect(astryx.pixel).toBeTypeOf('function')
    expect(astryx.proportional).toBeTypeOf('function')
    expect(dateSample).toBe('2026-09-19')
  })
})
