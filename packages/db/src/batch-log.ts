import type { Logger } from 'drizzle-orm'

/**
 * Reports a batch as one query, because it is one round trip: the statements joined in order, then their parameters in the
 * same order. Drizzle does not call its logger for a batch.
 */
export function logBatch(
  logger: Logger,
  queries: readonly { readonly sql: string; readonly params: readonly unknown[] }[],
): void {
  logger.logQuery(queries.map((query) => query.sql).join(';\n'), queries.flatMap((query) => query.params))
}
