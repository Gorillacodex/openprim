const codes = ['MORNING_DOCUMENT_READ_INPUT', 'MORNING_DOCUMENT_READ_INVALID', 'MORNING_DOCUMENT_READ_AMBIGUOUS',
  'MORNING_DOCUMENT_READ_UNAVAILABLE', 'MORNING_DOCUMENT_READ_UNSUPPORTED_RUNTIME'] as const
export type MorningDocumentReadErrorCode = typeof codes[number]
export class MorningDocumentReadError extends Error {
  override readonly name = 'MorningDocumentReadError'
  constructor(readonly code: MorningDocumentReadErrorCode) { super(code) }
}
export function isMorningDocumentReadError(value: unknown): value is MorningDocumentReadError {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return row.name === 'MorningDocumentReadError' && codes.some(code => row.code === code) && row.message === row.code
}
export function fail(code: MorningDocumentReadErrorCode = 'MORNING_DOCUMENT_READ_INVALID'): never { throw new MorningDocumentReadError(code) }
