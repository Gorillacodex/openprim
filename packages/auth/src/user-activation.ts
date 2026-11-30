const codes = ['AUTH_ACTIVATION_INVALID_INPUT', 'AUTH_ACTIVATION_NOT_FOUND', 'AUTH_ACTIVATION_INTEGRITY', 'AUTH_ACTIVATION_UNAVAILABLE'] as const
export type UserActivationErrorCode = typeof codes[number]
/** Stable activation failures contain no credential, user identifier or backend diagnostic. */
export class UserActivationError extends Error {
  override readonly name = 'UserActivationError'
  readonly field = 'userId'
  constructor(readonly code: UserActivationErrorCode) { super(code) }
}
export function isUserActivationError(value: unknown): value is UserActivationError {
  if (!value || typeof value !== 'object') return false
  const error = value as Record<string, unknown>
  return error.name === 'UserActivationError' && error.field === 'userId' && typeof error.code === 'string'
    && codes.some(code => code === error.code) && error.message === error.code
}
