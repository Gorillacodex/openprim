import { neon } from '@neondatabase/serverless'
import type { HTTPTransactionOptions } from '@neondatabase/serverless'
import type { Logger } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/neon-http'
import type { NeonHttpDatabase } from 'drizzle-orm/neon-http'
import { logBatch } from '../batch-log.js'
import type { Schema } from '../index.js'

export type NeonHttpFetchOptions = HTTPTransactionOptions<false, false>['fetchOptions']

type PreparableItem = {
  _prepare(): { getQuery(): { readonly sql: string; readonly params: readonly unknown[] } }
}

export function createNeonHttpClient<S extends Schema>(opts: {
  connectionString: string
  schema?: S
  /** Native fetch options; the caller owns signal lifetime and timer cleanup. */
  fetchOptions?: NeonHttpFetchOptions
  /** Drizzle's query logger; a batch is reported as one query. It also receives the bound parameter values. */
  logger?: Logger | undefined
}): Omit<NeonHttpDatabase<S>, 'transaction'> {
  const sql = opts.fetchOptions === undefined
    ? neon(opts.connectionString)
    : neon(opts.connectionString, { fetchOptions: opts.fetchOptions })
  const logger = opts.logger
  const db = drizzle(sql, { schema: opts.schema, logger })
  if (logger !== undefined) {
    const batch = db.batch.bind(db)
    db.batch = async (items) => {
      // Drizzle's batch reads each statement by the same two calls. It gets the statements prepared here, because preparing
      // again would run default functions again and send other values than the logger saw.
      const prepared = items.map((item) => (item as unknown as PreparableItem)._prepare())
      logBatch(logger, prepared.map((query) => query.getQuery()))
      return batch(prepared.map((query) => ({ _prepare: () => query })) as unknown as typeof items)
    }
  }
  return db
}
