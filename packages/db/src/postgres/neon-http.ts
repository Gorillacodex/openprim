import { neon } from '@neondatabase/serverless'
import type { HTTPTransactionOptions } from '@neondatabase/serverless'
import { drizzle } from 'drizzle-orm/neon-http'
import type { NeonHttpDatabase } from 'drizzle-orm/neon-http'
import type { Schema } from '../index.js'

export type NeonHttpFetchOptions = HTTPTransactionOptions<false, false>['fetchOptions']

export function createNeonHttpClient<S extends Schema>(opts: {
  connectionString: string
  schema?: S
  /** Native fetch options; the caller owns signal lifetime and timer cleanup. */
  fetchOptions?: NeonHttpFetchOptions
}): Omit<NeonHttpDatabase<S>, 'transaction'> {
  const sql = opts.fetchOptions === undefined
    ? neon(opts.connectionString)
    : neon(opts.connectionString, { fetchOptions: opts.fetchOptions })
  return drizzle(sql, { schema: opts.schema })
}
