export class RelativeUrlError extends Error {
  override readonly name = 'RelativeUrlError'
  readonly code = 'INVALID_RELATIVE_URL'
  readonly field = 'url'
  constructor() { super('INVALID_RELATIVE_URL') }
}
export function isRelativeUrlError(value: unknown): value is RelativeUrlError {
  if (!value || typeof value !== 'object') return false
  const error = value as Record<string, unknown>
  return error.name === 'RelativeUrlError' && error.code === 'INVALID_RELATIVE_URL'
    && error.message === 'INVALID_RELATIVE_URL' && error.field === 'url'
}
function invalid(): never { throw new RelativeUrlError() }
function text(value: unknown, maximum: number): string {
  if (typeof value !== 'string' || !value.length || value.length > maximum || value.trim() !== value
    || /[\x00-\x1f\x7f\ud800-\udfff]/u.test(value)) invalid()
  return value
}

function safePath(source: string): void {
  let path = source
  for (let depth = 0; depth < 6; depth++) {
    if (!path.startsWith('/') || path.startsWith('//') || /[\\\x00-\x1f\x7f]/.test(path)) invalid()
    const current = new URL(path, 'https://relative.invalid')
    if (current.origin !== 'https://relative.invalid' || current.pathname.startsWith('//')) invalid()
    const decoded = decodeURIComponent(path)
    if (decoded === path) return
    path = decoded
  }
  invalid()
}
/** Navigation safety only; actual target/ownership policy is still enforced by the backend. */
export function normalizeRelativeUrl(value: unknown): string {
  const input = text(value, 2048)
  try {
    if (input.includes('\\')) invalid()
    decodeURIComponent(input)
    safePath(input.split(/[?#]/, 1)[0]!)
    const parsed = new URL(input, 'https://relative.invalid')
    if (parsed.origin !== 'https://relative.invalid') invalid()
    safePath(parsed.pathname)
    return parsed.pathname + parsed.search + parsed.hash
  } catch { return invalid() }
}
