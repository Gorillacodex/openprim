import { isVendorNotFoundError, isVendorAuthorizationError, isVendorStateError, isVendorAlreadyExistsError, isCommissionRateError } from '../errors.js'
import { isTransactionCapabilityError } from '@platform-modules/db'
import { isAccountError } from '@platform-modules/ledger/accounts'
import { isPayoutError } from '@platform-modules/billing/payouts'
import { isPurchaseError } from '@platform-modules/commerce-checkout/purchase'
import { isOrderFinanceError } from '@platform-modules/commerce-orders/finance'

const statuses = { SELLER_INVALID_INPUT: 422, SELLER_NOT_FOUND: 404, SELLER_FORBIDDEN: 403,
  SELLER_CONFLICT: 409, SELLER_UNCONFIGURED: 409, SELLER_INVALID_STATE: 409, SELLER_INTEGRITY: 500 } as const
export type SellerSettlementErrorCode = keyof typeof statuses
export class SellerSettlementError extends Error {
  override readonly name = 'SellerSettlementError'
  readonly httpStatus: number
  constructor(readonly code: SellerSettlementErrorCode, readonly field?: string) { super(code); this.httpStatus = statuses[code] }
}
export function isSellerSettlementError(error: unknown): error is SellerSettlementError {
  if (!error || typeof error !== 'object') return false
  const value = error as Record<string, unknown>
  return value.name === 'SellerSettlementError' && typeof value.code === 'string' && Object.hasOwn(statuses, value.code)
    && value.httpStatus === statuses[value.code as SellerSettlementErrorCode] && typeof value.message === 'string'
}
export function invalid(field: string): never { throw new SellerSettlementError('SELLER_INVALID_INPUT', field) }
export function integrity(condition: boolean): asserts condition { if (!condition) throw new SellerSettlementError('SELLER_INTEGRITY') }
export async function safely<T>(work: () => Promise<T>): Promise<T> {
  try { return await work() }
  catch (error) {
    if (isSellerSettlementError(error) || isTransactionCapabilityError(error) || isAccountError(error)
      || isPayoutError(error) || isPurchaseError(error) || isOrderFinanceError(error)
      || isVendorNotFoundError(error) || isVendorAuthorizationError(error) || isVendorStateError(error)
      || isVendorAlreadyExistsError(error) || isCommissionRateError(error)) throw error
    throw new SellerSettlementError('SELLER_INTEGRITY')
  }
}
