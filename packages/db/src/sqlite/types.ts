import type { SQLiteTransaction } from 'drizzle-orm/sqlite-core'
import type { SQLWrapper } from 'drizzle-orm'
import type { Transaction } from '../index.js'

export type Schema = Record<string, unknown>

export type SQLiteQuerier<S extends Schema = Record<string, never>> = {
  readonly _schema?: S
  select: (...args: unknown[]) => unknown
  insert: (table: unknown) => unknown
  update: (table: unknown) => unknown
  delete: (table: unknown) => unknown
  execute: (query: SQLWrapper) => Promise<unknown>
}

type SQLiteTransactionHandle<S extends Schema> = Pick<
  SQLiteTransaction<'async', unknown, S, Record<string, never>>,
  | 'query'
  | '$with'
  | '$count'
  | 'with'
  | 'select'
  | 'selectDistinct'
  | 'update'
  | 'insert'
  | 'delete'
  | 'run'
  | 'all'
  | 'get'
  | 'values'
>

export type SQLiteTransactionalDatabase<S extends Schema = Record<string, never>> = SQLiteQuerier<S> & {
  transaction<T>(
    fn: (tx: SQLiteTransactionHandle<S> & Transaction<S>) => Promise<T>,
  ): Promise<T>
}
