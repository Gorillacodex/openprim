export type AccountErrorCode =
  | 'ACCOUNT_INVALID_INPUT' | 'ACCOUNT_NOT_FOUND' | 'ACCOUNT_CONFLICT'
  | 'ACCOUNT_CURRENCY_MISMATCH' | 'ACCOUNT_FROZEN' | 'ACCOUNT_CREDIT_CASHOUT'
  | 'ACCOUNT_INSUFFICIENT_FUNDS' | 'ACCOUNT_REVERSAL_EXCEEDS_CREDIT'
  | 'ACCOUNT_RESTORE_EXCEEDS_RESERVATION' | 'ACCOUNT_INVALID_RESERVATION'
  | 'ACCOUNT_FUNDS_CHANGED' | 'ACCOUNT_INVARIANT' | 'ACCOUNT_CAPACITY'
  | 'ACCOUNT_MIGRATION_FAILED'

const codes = new Set<string>([
  'ACCOUNT_INVALID_INPUT', 'ACCOUNT_NOT_FOUND', 'ACCOUNT_CONFLICT',
  'ACCOUNT_CURRENCY_MISMATCH', 'ACCOUNT_FROZEN', 'ACCOUNT_CREDIT_CASHOUT',
  'ACCOUNT_INSUFFICIENT_FUNDS', 'ACCOUNT_REVERSAL_EXCEEDS_CREDIT',
  'ACCOUNT_RESTORE_EXCEEDS_RESERVATION', 'ACCOUNT_INVALID_RESERVATION',
  'ACCOUNT_FUNDS_CHANGED', 'ACCOUNT_INVARIANT', 'ACCOUNT_CAPACITY', 'ACCOUNT_MIGRATION_FAILED',
])

export class AccountError extends Error {
  override readonly name = 'AccountError'
  constructor(readonly code: AccountErrorCode, readonly field?: string) {
    super(field === undefined ? code : `${code}: ${field}`)
  }
}

export function isAccountError(error: unknown): error is AccountError {
  return typeof error === 'object' && error !== null && 'name' in error
    && error.name === 'AccountError' && 'code' in error && typeof error.code === 'string'
    && codes.has(error.code) && 'message' in error && typeof error.message === 'string'
}
