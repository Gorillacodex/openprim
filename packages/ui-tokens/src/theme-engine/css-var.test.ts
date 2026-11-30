import { describe, it, expect } from 'vitest'
import { cssVarFor } from './css-var'

describe('cssVarFor', () => {
  it('color keys map to --openprim-color-* (matches ui-tokens colorVar)', () => {
    expect(cssVarFor('fg')).toBe('--openprim-color-fg')
    expect(cssVarFor('accent')).toBe('--openprim-color-accent')
    expect(cssVarFor('success-fg')).toBe('--openprim-color-success-fg')
  })
  it('shape keys are already namespaced → --openprim-<key>', () => {
    expect(cssVarFor('radius-sm')).toBe('--openprim-radius-sm')
    expect(cssVarFor('font-size-base')).toBe('--openprim-font-size-base')
    expect(cssVarFor('font-weight-bold')).toBe('--openprim-font-weight-bold')
  })
})
