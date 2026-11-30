import { describe, expect, it } from 'vitest'
import type { SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { loadOrderChildren, loadOrdersChildrenBatch } from './order-assembly.js'
import { orderLine, orderStep, vendorSplit } from './schema.js'

function sequentialReader(failure?: Error) {
  const calls: unknown[] = []
  const predicates: SQL[] = []
  let active = 0
  let peak = 0
  const query = {
    select: () => ({
      from: (table: unknown) => ({
        where: async (predicate: SQL) => {
          calls.push(table)
          predicates.push(predicate)
          active += 1
          peak = Math.max(peak, active)
          await Promise.resolve()
          active -= 1
          if (failure) throw failure
          return []
        },
      }),
    }),
  }
  return { query, calls, predicates, peak: () => peak }
}

describe('order child query sequencing', () => {
  it('single order never runs concurrent reads on a transaction-shaped querier', async () => {
    const reader = sequentialReader()
    expect(await loadOrderChildren(reader.query as never, 'owned-order')).toEqual({ lines: [], splits: [], steps: {} })
    expect(reader.peak()).toBe(1)
    expect(reader.calls).toEqual([orderLine, vendorSplit, orderStep])
    const dialect = new PgDialect()
    expect(reader.predicates.map(predicate => dialect.sqlToQuery(predicate).params)).toEqual([['owned-order'], ['owned-order'], ['owned-order']])
  })

  it('batch order children preserve predicates and run serially', async () => {
    const reader = sequentialReader()
    const result = await loadOrdersChildrenBatch(reader.query as never, ['order-a', 'order-b'])
    expect(reader.peak()).toBe(1)
    expect(reader.calls).toEqual([orderLine, vendorSplit, orderStep])
    const dialect = new PgDialect()
    expect(reader.predicates.map(predicate => dialect.sqlToQuery(predicate).params)).toEqual([['order-a', 'order-b'], ['order-a', 'order-b'], ['order-a', 'order-b']])
    expect(result.linesByOrderId.size).toBe(0)
    expect(result.splitsByOrderId.size).toBe(0)
    expect(result.stepsByOrderId.size).toBe(0)
  })

  it('query failure propagates without starting subsequent reads', async () => {
    const failure = new Error('fixture read failure')
    const reader = sequentialReader(failure)
    await expect(loadOrderChildren(reader.query as never, 'owned-order')).rejects.toBe(failure)
    expect(reader.calls).toEqual([orderLine])
  })

  it('empty batch performs no query', async () => {
    const reader = sequentialReader()
    await loadOrdersChildrenBatch(reader.query as never, [])
    expect(reader.calls).toEqual([])
    expect(reader.peak()).toBe(0)
  })
})
