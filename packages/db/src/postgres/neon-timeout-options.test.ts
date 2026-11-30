import { expect, it } from 'vitest'
import { isNeonServerlessConfigurationError, validateNeonTimeoutOptions, validateNeonTimeoutUrl } from './neon-timeout-options.js'

it('copies only representable native timeout fields without adding defaults or runtime extras', () => {
  expect(validateNeonTimeoutOptions({})).toEqual({})
  expect(validateNeonTimeoutOptions({ connectionTimeoutMillis: 1, query_timeout: 2_147_483_647,
    statement_timeout: 900, connectionString: 'not forwarded', Client: class {} } as never))
    .toEqual({ connectionTimeoutMillis: 1, query_timeout: 2_147_483_647, statement_timeout: 900 })
})

it.each([0, -1, 0.5, NaN, Infinity, -Infinity, 2_147_483_648, '100', false])(
  'rejects invalid native timer input %s', (value) => {
    for (const field of ['connectionTimeoutMillis', 'query_timeout', 'statement_timeout'] as const) {
      expect(() => validateNeonTimeoutOptions({ [field]: value } as never))
        .toThrow(expect.objectContaining({ code: 'NEON_SERVERLESS_CONFIGURATION', field, reason: 'invalid-timeout' }))
    }
  },
)

it.each([null, [], 'timeout'])('rejects nonobject configuration %s safely', (value) => {
  expect(() => validateNeonTimeoutOptions(value as never)).toThrow('NEON_SERVERLESS_CONFIGURATION')
})

it('recognizes only its safe structural configuration identity', () => {
  let error: unknown
  try { validateNeonTimeoutOptions({ query_timeout: 0 }) } catch (caught) { error = caught }
  expect(isNeonServerlessConfigurationError(error)).toBe(true)
  expect(isNeonServerlessConfigurationError({ name: 'NeonServerlessConfigurationError',
    message: 'NEON_SERVERLESS_CONFIGURATION', code: 'NEON_SERVERLESS_CONFIGURATION',
    field: 'query_timeout', reason: 'invalid-timeout' })).toBe(true)
  expect(isNeonServerlessConfigurationError({ field: 'query_timeout', reason: 'invalid-timeout' })).toBe(false)
  expect(isNeonServerlessConfigurationError(null)).toBe(false)
})

it.each(['query_timeout=1', 'statement_timeout=1', 'options=-c%20statement_timeout=0',
  '%71uery_timeout=1', 'query_timeout=1&query_timeout=0', 'options=one&options=two'])(
  'rejects decoded conflicting URL names including duplicates %s', (query) => {
    expect(() => validateNeonTimeoutUrl('postgresql://fixture:secret@fixture.invalid/db?' + query))
      .toThrow(expect.objectContaining({ reason: 'conflicting-url-option', message: 'NEON_SERVERLESS_CONFIGURATION' }))
  },
)

it('preserves case-sensitive SDK name semantics and ignores noninfluential timeout names', () => {
  expect(() => validateNeonTimeoutUrl(
    'postgresql://fixture:secret@fixture.invalid/db?Query_timeout=1&connectionTimeoutMillis=0&connect_timeout=0',
  )).not.toThrow()
})

it.each(['host=fixture dbname=db', 'postgresql://fixture:secret@host/db?broken=%',
  'postgresql://fixture:secret@host/db?raw space=yes', 'postgresql://fixture:secret@host/db\n',
  'postgresql://%FF:secret@host/db', 'postgresql://fixture:%FF@host/db',
  'postgresql://fixture:secret@host/db%FF', 'postgresql://fixture:secret@host/db%25',
  'https://fixture:secret@host/db', 'postgresql:///db', 'postgresql://host'])(
  'rejects unsupported URI/preprocessing syntax without exposing it', (uri) => {
    let failure: unknown
    try { validateNeonTimeoutUrl(uri) } catch (error) { failure = error }
    expect(failure).toMatchObject({ message: 'NEON_SERVERLESS_CONFIGURATION', reason: 'invalid-url' })
    expect(String(failure)).not.toContain(uri)
    expect(String(failure)).not.toContain('secret')
  },
)
