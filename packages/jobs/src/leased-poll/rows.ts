import { and, eq, gt, sql } from 'drizzle-orm'
import type { PostgresTransaction, Querier } from '@platform-modules/db'
import { jobsTable, type JobRow } from '../db-poll.js'
import { jobLeasesTable, type LeasedJobsSchema } from './schema.js'
import type { JobLease, JobLeaseTarget } from './types.js'
import { integrity, lost } from './errors.js'

export type LeaseRow = typeof jobLeasesTable.$inferSelect
export interface LeaseContext { job: JobRow; lease: LeaseRow }
function date(value: Date): boolean {
  return value instanceof Date && Number.isFinite(value.getTime()) && value.getUTCFullYear() >= 1 && value.getUTCFullYear() <= 9999
}
export function nativeJob(row: JobRow, expected: JobRow['status']): void {
  integrity(row.status === expected && Number.isSafeInteger(row.attempts) && row.attempts >= 0
    && Number.isSafeInteger(row.maxAttempts) && row.maxAttempts >= 1 && row.maxAttempts <= 32
    && row.attempts <= row.maxAttempts && (expected !== 'processing' || row.attempts < row.maxAttempts)
    && date(row.createdAt) && date(row.scheduledFor))
}
export function leaseView(row: LeaseRow): JobLease {
  integrity(date(row.createdAt) && date(row.expiresAt) && row.expiresAt > row.createdAt
    && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(row.workerId))
  return { jobId: row.jobId, workerId: row.workerId, token: row.token, expiresAt: new Date(row.expiresAt) }
}
/** Numeric epoch text avoids assumptions about adapter timestamp result parsing. */
export async function now<S extends LeasedJobsSchema>(q: Querier<S>): Promise<Date> {
  const raw: unknown = await q.execute(sql`SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::text AS now`)
  const rows: unknown = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? (raw as { rows?: unknown }).rows : undefined
  integrity(Array.isArray(rows) && rows.length === 1)
  const value = (rows[0] as { now?: unknown }).now
  integrity(typeof value === 'string' && /^-?[0-9]{1,16}$/.test(value))
  const millis = Number(value), result = new Date(millis)
  integrity(Number.isSafeInteger(millis) && date(result))
  return result
}
export function key(target: JobLeaseTarget) {
  return and(eq(jobLeasesTable.jobId, target.jobId), eq(jobLeasesTable.token, target.token), eq(jobLeasesTable.workerId, target.workerId))
}
/** The parent always locks before its lease; every completion, renewal and recovery uses this order. */
export async function loadLive<S extends LeasedJobsSchema>(tx: PostgresTransaction<S>, target: JobLeaseTarget): Promise<LeaseContext> {
  const [job] = await tx.select().from(jobsTable).where(eq(jobsTable.id, target.jobId)).for('update')
  if (!job || job.status !== 'processing') return lost()
  const [lease] = await tx.select().from(jobLeasesTable).where(and(key(target), gt(jobLeasesTable.expiresAt, sql`clock_timestamp()`))).for('update')
  if (!lease) return lost()
  nativeJob(job, 'processing'); leaseView(lease)
  return { job, lease }
}
export async function removeLive<S extends LeasedJobsSchema>(tx: PostgresTransaction<S>, target: JobLeaseTarget): Promise<void> {
  const [removed] = await tx.delete(jobLeasesTable).where(and(key(target), gt(jobLeasesTable.expiresAt, sql`clock_timestamp()`)))
    .returning({ jobId: jobLeasesTable.jobId })
  if (removed?.jobId !== target.jobId) lost()
}
export function failedResult(original: JobRow, result: JobRow | undefined, code: string): asserts result is JobRow {
  integrity(result !== undefined && result.id === original.id && result.attempts === original.attempts + 1
    && result.maxAttempts === original.maxAttempts && result.type === original.type && result.lastError === code)
  nativeJob(result, result.attempts >= result.maxAttempts ? 'failed' : 'pending')
  integrity(result.status !== 'failed' || (result.failedAt !== null && date(result.failedAt)))
}
