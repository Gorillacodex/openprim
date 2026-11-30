import type { TransactionalDatabase } from '@platform-modules/db'
import type { Pool } from 'pg'

/** Type declaration for the existing test-only native harness; no production package uses it. */
export function startNativeProofDatabase<S extends Record<string, unknown>>(
  schema: S,
  prepare: (db: TransactionalDatabase<S>) => Promise<void>,
): Promise<{ db: TransactionalDatabase<S>; pool: Pool; stop(): Promise<void> }>
