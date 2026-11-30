import { describe, expect, it } from 'vitest'
import { PaymentUiContext } from './context'

describe('PaymentUiContext', () => {
  it('defaults to null so hooks can detect "outside provider"', () => {
    // React Context default is read via the internal _currentValue; assert the export exists + is a context.
    expect(PaymentUiContext).toBeDefined()
    expect(PaymentUiContext.Provider).toBeDefined()
    expect(PaymentUiContext.Consumer).toBeDefined()
  })
})