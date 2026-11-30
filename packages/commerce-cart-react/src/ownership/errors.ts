const codes = new Set([
  'OWNED_CART_BINDING_PROVIDER_MISSING', 'OWNED_CART_BINDING_INVALID_WIRE', 'OWNED_CART_BINDING_TRANSPORT',
  'OWNED_CART_BINDING_BUSY', 'OWNED_CART_BINDING_INVALID_STATE', 'OWNED_CART_BINDING_CONFLICT',
])
export type OwnedCartBindingErrorCode = 'OWNED_CART_BINDING_PROVIDER_MISSING' | 'OWNED_CART_BINDING_INVALID_WIRE'
  | 'OWNED_CART_BINDING_TRANSPORT' | 'OWNED_CART_BINDING_BUSY' | 'OWNED_CART_BINDING_INVALID_STATE' | 'OWNED_CART_BINDING_CONFLICT'
export class OwnedCartBindingError extends Error {
  override readonly name = 'OwnedCartBindingError'
  constructor(readonly code: OwnedCartBindingErrorCode) { super(code) }
}
export function isOwnedCartBindingError(value: unknown): value is OwnedCartBindingError {
  if (!value || typeof value !== 'object') return false
  const error = value as Record<string, unknown>
  return error.name === 'OwnedCartBindingError' && typeof error.code === 'string' && codes.has(error.code) && error.message === error.code
}
export function invalid(): never { throw new OwnedCartBindingError('OWNED_CART_BINDING_INVALID_WIRE') }
export function safeError(value: unknown): OwnedCartBindingError {
  return new OwnedCartBindingError(isOwnedCartBindingError(value) ? value.code : 'OWNED_CART_BINDING_TRANSPORT')
}
