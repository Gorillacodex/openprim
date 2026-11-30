export type NeonServerlessTimeoutOptions = {
  connectionTimeoutMillis?: number
  query_timeout?: number
  statement_timeout?: number
}

export class NeonServerlessConfigurationError extends Error {
  override readonly name = 'NeonServerlessConfigurationError'
  readonly code = 'NEON_SERVERLESS_CONFIGURATION' as const
  constructor(
    readonly field: keyof NeonServerlessTimeoutOptions | 'poolConfig' | 'connectionString',
    readonly reason: 'invalid-timeout' | 'invalid-url' | 'conflicting-url-option',
  ) { super('NEON_SERVERLESS_CONFIGURATION') }
}

export function isNeonServerlessConfigurationError(error: unknown): error is NeonServerlessConfigurationError {
  if (!error || typeof error !== 'object') return false
  const value = error as Record<string, unknown>
  return value.name === 'NeonServerlessConfigurationError'
    && value.code === 'NEON_SERVERLESS_CONFIGURATION' && value.message === value.code
    && (value.field === 'connectionTimeoutMillis' || value.field === 'query_timeout'
      || value.field === 'statement_timeout' || value.field === 'poolConfig' || value.field === 'connectionString')
    && (value.reason === 'invalid-timeout' || value.reason === 'invalid-url'
      || value.reason === 'conflicting-url-option')
}

const fields = ['connectionTimeoutMillis', 'query_timeout', 'statement_timeout'] as const

/** Internal validated copy; extra runtime pool/credential keys are never forwarded. */
export function validateNeonTimeoutOptions(input: NeonServerlessTimeoutOptions): NeonServerlessTimeoutOptions {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new NeonServerlessConfigurationError('poolConfig', 'invalid-timeout')
  }
  const result: NeonServerlessTimeoutOptions = {}
  for (const field of fields) {
    const value = input[field]
    if (value === undefined) continue
    if (!Number.isInteger(value) || value < 1 || value > 2_147_483_647) {
      throw new NeonServerlessConfigurationError(field, 'invalid-timeout')
    }
    result[field] = value
  }
  return result
}

/** Internal URI subset whose query-key parsing matches the pinned native parser. */
export function validateNeonTimeoutUrl(connectionString: string): void {
  if (typeof connectionString !== 'string'
    || !/^postgres(?:ql)?:\/\//i.test(connectionString)
    || /[\u0000-\u0020\u007f\\]/.test(connectionString)
    || /%(?![0-9a-f]{2})/i.test(connectionString)) {
    throw new NeonServerlessConfigurationError('connectionString', 'invalid-url')
  }
  let url: URL
  try {
    url = new URL(connectionString)
    // Neon1.1.0's bundled url shim rewrites the protocol before WHATWG parsing.
    // Its auth/path decoding is followed by pg's additional decodeURI(path).
    const nativeUrl = new URL('http:' + connectionString.slice(url.protocol.length))
    decodeURIComponent(nativeUrl.username)
    decodeURIComponent(nativeUrl.password)
    decodeURI(decodeURIComponent(nativeUrl.pathname))
  } catch {
    throw new NeonServerlessConfigurationError('connectionString', 'invalid-url')
  }
  if (!url.hostname || !url.pathname) {
    throw new NeonServerlessConfigurationError('connectionString', 'invalid-url')
  }
  // SDK1.1.0's bundled WHATWG url shim decodes names case-sensitively.
  // Reject every conflicting occurrence, including percent-encoded and duplicate names.
  for (const name of url.searchParams.keys()) {
    if (name === 'query_timeout' || name === 'statement_timeout' || name === 'options') {
      throw new NeonServerlessConfigurationError('connectionString', 'conflicting-url-option')
    }
  }
}
