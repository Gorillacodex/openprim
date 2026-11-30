import { describe, expect, it } from 'vitest'
import * as contract from './contract.js'
import * as root from './index.js'
import * as returns from './returns.js'

const original = { ...root, ...returns }

describe('original browser order contract', () => {
  it('shares the exact original status list and guard without duplicating enum values', () => {
    expect(contract.ORDER_STATUSES).toBe(root.ORDER_STATUSES)
    expect(contract.isOrderStatus).toBe(root.isOrderStatus)
    for (const value of root.ORDER_STATUSES) expect(contract.isOrderStatus(value)).toBe(true)
    expect(contract.isOrderStatus('invented-paid')).toBe(false)
  })
  it('retains the original structural guard identity and behavior for every error family', () => {
    const cases = [
      ['isOrderValidationError', new root.OrderValidationError('input')],
      ['isOrderIntegrityError', new root.OrderIntegrityError('total')],
      ['isOrderNotFoundError', new root.OrderNotFoundError('order-id')],
      ['isOrderNotChargeableError', new root.OrderNotChargeableError('order-id')],
      ['isOrderIdempotencyConflictError', new root.OrderIdempotencyConflictError({ idempotencyKey: 'original' })],
      ['isOrderChargeConflictError', new root.OrderChargeConflictError({ orderId: 'order-id', existingChargeRef: 'original', attemptedChargeRef: 'other' })],
      ['isRefundExceedsPaidError', new root.RefundExceedsPaidError({ orderId: 'order-id', requested: 2n, alreadyRefunded: 0n, paid: 1n })],
      ['isImmutableFieldError', new root.ImmutableFieldError('currency')],
      ['isOrderMigrateError', new root.OrderMigrateError('schema')],
      ['isReturnTransitionError', new returns.ReturnTransitionError({ from: 'rejected', command: 'approve' })],
    ] as const
    for (const [name, error] of cases) {
      expect(contract[name]).toBe(original[name])
      expect(contract[name](error)).toBe(true)
      expect(contract[name]({ name: error.name, code: error.code })).toBe(true)
      expect(contract[name]({ name: error.name, code: 'WRONG' })).toBe(false)
      expect(contract[name](null)).toBe(false)
    }
  })
})
