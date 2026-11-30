import { FraudContextError } from './errors.js'

/** PostgreSQL COUNT returns exactly one row, either directly or inside its driver result wrapper. */
export function countResult(result: unknown): number {
  const rows: unknown = Array.isArray(result) ? result
    : result && typeof result === 'object' ? (result as { rows?: unknown }).rows : undefined
  if (!Array.isArray(rows) || rows.length !== 1) throw new FraudContextError('count')
  const row: unknown = rows[0]
  if (!row || typeof row !== 'object') throw new FraudContextError('count')
  const count = (row as { cnt?: unknown }).cnt
  if (typeof count !== 'string' && typeof count !== 'number' && typeof count !== 'bigint') throw new FraudContextError('count')
  if (typeof count === 'string' && !/^[0-9]{1,16}$/.test(count)) throw new FraudContextError('count')
  if (typeof count === 'bigint' && (count < 0n || count > BigInt(Number.MAX_SAFE_INTEGER))) throw new FraudContextError('count')
  const value = Number(count)
  if (!Number.isSafeInteger(value) || value < 0) throw new FraudContextError('count')
  return value
}
