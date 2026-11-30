const codes = ['SELLER_BINDING_PROVIDER_MISSING', 'SELLER_BINDING_INVALID_WIRE', 'SELLER_BINDING_TRANSPORT',
  'SELLER_BINDING_BUSY', 'SELLER_BINDING_REFRESH_REQUIRED'] as const
export type SellerBindingErrorCode = typeof codes[number]
export class SellerBindingError extends Error {
  override readonly name = 'SellerBindingError'
  constructor(readonly code: SellerBindingErrorCode) { super(code) }
}
export function isSellerBindingError(value: unknown): value is SellerBindingError {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return row.name === 'SellerBindingError' && codes.some(code => code === row.code) && row.message === row.code
}
export function invalid(): never { throw new SellerBindingError('SELLER_BINDING_INVALID_WIRE') }
export function safeError(value: unknown): SellerBindingError {
  return isSellerBindingError(value) ? new SellerBindingError(value.code) : new SellerBindingError('SELLER_BINDING_TRANSPORT')
}
