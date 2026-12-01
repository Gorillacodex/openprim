import { describe, it, expect, vi } from 'vitest'
import type { Querier } from './index.js'
import { supportsPostgresTransactions, withAdvisoryLock } from './locking.js'
import { createNeonHttpClient } from './postgres/neon-http.js'
import { createPgliteClient } from './postgres/pglite.js'

describe('supportsPostgresTransactions', () => {
  it('detects a transaction-capable adapter and its callback handle', async () => {
    const db = createPgliteClient()
    try {
      expect(supportsPostgresTransactions(db)).toBe(true)
      await db.transaction(async (tx) => {
        expect(supportsPostgresTransactions(tx)).toBe(true)
      })
    } finally {
      await db.$client.close()
    }
  })

  it('recognizes the query-only Neon HTTP handle despite its runtime method', () => {
    const db = createNeonHttpClient({ connectionString: 'postgresql://user:pass@db.example.test/app' })
    expect(typeof Reflect.get(db, 'transaction')).toBe('function')
    expect(supportsPostgresTransactions(db)).toBe(false)
  })
})

describe('withAdvisoryLock', () => {
  it('postgres: executes lock query then fn', async () => {
    const execute = vi.fn().mockResolvedValue(undefined)
    const db = { execute } as unknown as Querier
    const fn = vi.fn().mockResolvedValue('result')

    const result = await withAdvisoryLock(db, 123n, fn, 'postgres')

    expect(execute).toHaveBeenCalledTimes(1)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(result).toBe('result')
  })

  it('sqlite: skips lock query, runs fn directly', async () => {
    const execute = vi.fn()
    const db = { execute } as unknown as Querier
    const fn = vi.fn().mockResolvedValue('result')

    const result = await withAdvisoryLock(db, 123n, fn, 'sqlite')

    expect(execute).not.toHaveBeenCalled()
    expect(fn).toHaveBeenCalledTimes(1)
    expect(result).toBe('result')
  })
})
