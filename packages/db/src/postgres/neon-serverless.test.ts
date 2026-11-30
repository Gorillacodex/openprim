import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getTransactionIdentity, type PostgresTransaction } from '../index.js'
import { createNeonServerlessClient } from './neon-serverless.js'

const mocks = vi.hoisted(() => ({
  drizzle: vi.fn(),
  pool: vi.fn(),
  end: vi.fn(async () => undefined),
  on: vi.fn(),
}))

vi.mock('@neondatabase/serverless', () => ({
  Pool: class {
    Client = class {}
    constructor(options: unknown) {
      mocks.pool(options)
    }
    end = mocks.end
    on = mocks.on
  },
}))

vi.mock('drizzle-orm/neon-serverless', () => ({ drizzle: mocks.drizzle }))

beforeEach(() => { vi.clearAllMocks(); mocks.drizzle.mockReturnValue({ transaction: vi.fn() }) })

it('wraps Neon serverless transactions with normalized callback capabilities', async () => {
  const raw = {
    execute: vi.fn(async () => ({ rows: [{ value: 1 }] })),
  }
  mocks.drizzle.mockReturnValue({
    transaction: async <T>(callback: (tx: typeof raw) => Promise<T>) => callback(raw),
  })

  const db = createNeonServerlessClient({ connectionString: 'postgres://test' })
  let escaped: PostgresTransaction<Record<string, unknown>> | undefined

  await db.transaction(async (tx) => {
    escaped = tx
    expect(getTransactionIdentity(tx)).toBe(getTransactionIdentity(tx))
    await expect(tx.execute<{ value: number }>({} as never)).resolves.toEqual([
      { value: 1 },
    ])
  })

  await expect(escaped!.execute({} as never)).rejects.toEqual(
    expect.objectContaining({ code: 'transaction-capability', reason: 'inactive' }),
  )
})

it('retains omitted SDK options and idempotently closes only the constructed pool', async () => {
  const schema = {}
  const db = createNeonServerlessClient({ connectionString: 'legacy-compatible', schema })
  expect(mocks.pool).toHaveBeenCalledWith({ connectionString: 'legacy-compatible' })
  expect(mocks.on).not.toHaveBeenCalled()
  expect(mocks.drizzle.mock.calls[0]?.[1]).toEqual({ schema })
  const close = db.close()
  expect(db.close()).toBe(close)
  await close
  expect(mocks.end).toHaveBeenCalledOnce()
})

it('forwards only validated timeout fields and installs instance-local WS/lifecycle tracking', () => {
  createNeonServerlessClient({ connectionString: 'postgresql://fixture:fixture@host/db',
    poolConfig: { connectionTimeoutMillis: 50, query_timeout: 90, statement_timeout: 80,
      connectionString: 'not forwarded', options: 'not forwarded', Client: class {} } as never })
  expect(mocks.pool).toHaveBeenCalledWith({ connectionString: 'postgresql://fixture:fixture@host/db',
    connectionTimeoutMillis: 50, query_timeout: 90, statement_timeout: 80 })
  expect(mocks.on).toHaveBeenCalledWith('connect', expect.any(Function))
})

it.each(['query_timeout=1', '%71uery_timeout=1&query_timeout=2', 'statement_timeout=0', 'options=-c%20statement_timeout=0'])(
  'rejects URL conflict before pool creation %s', (query) => {
    expect(() => createNeonServerlessClient({
      connectionString: 'postgresql://fixture:secret@host/db?' + query, poolConfig: { query_timeout: 10 },
    })).toThrow(expect.objectContaining({ code: 'NEON_SERVERLESS_CONFIGURATION', reason: 'conflicting-url-option' }))
    expect(mocks.pool).not.toHaveBeenCalled()
  },
)

it('rejects invalid timeout before pool creation without leaking the URL', () => {
  expect(() => createNeonServerlessClient({
    connectionString: 'postgresql://fixture:secret@host/db', poolConfig: { query_timeout: Infinity },
  })).toThrow('NEON_SERVERLESS_CONFIGURATION')
  expect(mocks.pool).not.toHaveBeenCalled()
})

it('constructs the same URL that was validated even when caller properties are getters', () => {
  let reads = 0
  const safe = 'postgresql://fixture:secret@fixture.invalid/db'
  createNeonServerlessClient({
    get connectionString() { reads += 1; return reads === 1 ? safe : safe + '?options=-c%20statement_timeout=0' },
    poolConfig: { statement_timeout: 100 },
  })
  expect(reads).toBe(1)
  expect(mocks.pool).toHaveBeenCalledWith({ connectionString: safe, statement_timeout: 100 })
})

it('adds termination only to opt-in bounded handles without changing graceful close', async () => {
  const standard = createNeonServerlessClient({ connectionString: 'legacy-compatible' })
  expect('terminate' in standard).toBe(false)
  const bounded = createNeonServerlessClient({ connectionString: 'postgresql://fixture@host/db', poolConfig: {} })
  expect(typeof bounded.terminate).toBe('function')
  const attempt = bounded.terminate()
  expect(bounded.terminate()).toBe(attempt)
  await attempt
  await bounded.close()
})

afterEach(() => { vi.useRealTimers() })

it('operation-only handles are terminating and clamp construction to their original budget', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  const controller = new AbortController()
  const db = createNeonServerlessClient({
    connectionString: 'postgresql://fixture@host/db',
    operation: { signal: controller.signal, remainingMs: () => 100 },
  })
  expect(mocks.pool).toHaveBeenCalledWith({
    connectionString: 'postgresql://fixture@host/db',
    connectionTimeoutMillis: 100, query_timeout: 100, statement_timeout: 100,
  })
  const closed = db.close()
  expect(db.close()).toBe(closed)
  await closed
  controller.abort()
  expect(mocks.end).toHaveBeenCalledOnce()
})

it('rejects an expired operation before allocating the native pool', () => {
  expect(() => createNeonServerlessClient({
    connectionString: 'postgresql://fixture@host/db',
    operation: { signal: new AbortController().signal, remainingMs: () => 0 },
  })).toThrow(expect.objectContaining({ code: 'NEON_OPERATION', reason: 'expired' }))
  expect(mocks.pool).not.toHaveBeenCalled()
})
