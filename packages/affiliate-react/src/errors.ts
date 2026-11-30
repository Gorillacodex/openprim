const codes = ['PROGRAM_BINDING_PROVIDER_MISSING', 'PROGRAM_BINDING_INVALID_WIRE', 'PROGRAM_BINDING_TRANSPORT', 'PROGRAM_BINDING_BUSY', 'PROGRAM_BINDING_INVALID_STATE'] as const
export type ProgramBindingErrorCode = typeof codes[number]
export class ProgramBindingError extends Error {
  override readonly name = 'ProgramBindingError'
  constructor(readonly code: ProgramBindingErrorCode) { super(code) }
}
export function isProgramBindingError(value: unknown): value is ProgramBindingError {
  if (!value || typeof value !== 'object') return false
  const error = value as Record<string, unknown>
  return error.name === 'ProgramBindingError' && typeof error.code === 'string'
    && codes.includes(error.code as ProgramBindingErrorCode) && error.message === error.code
}
export function invalid(): never { throw new ProgramBindingError('PROGRAM_BINDING_INVALID_WIRE') }
