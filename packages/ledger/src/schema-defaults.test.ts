import { describe, expect, it } from 'vitest'
import { is, SQL } from 'drizzle-orm'
import { getTableConfig, PgDialect } from 'drizzle-orm/pg-core'
import { walletBalances } from './schema.js'
import { walletVesting } from './vesting-schema.js'

describe('exported bigint defaults are migration-safe', () => {
  const dialect = new PgDialect()
  for (const table of [walletBalances, walletVesting]) {
    it(`${getTableConfig(table).name} emits exact zero SQL without bigint JSON metadata`, () => {
      const columns = getTableConfig(table).columns.filter(column => column.dataType === 'bigint')
      expect(columns.length).toBeGreaterThan(0)
      for (const column of columns) {
        const value = column.default
        expect(is(value, SQL)).toBe(true)
        if (!is(value, SQL)) throw new Error(`Expected SQL default for ${column.name}`)
        const query = dialect.sqlToQuery(value)
        expect(query).toMatchObject({ sql: '0', params: [] })
        expect(() => JSON.stringify({ default: query.sql })).not.toThrow()
      }
    })
  }
})
