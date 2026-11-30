import { and, eq } from 'drizzle-orm'
import { getTransactionIdentity, type PostgresTransaction } from '@platform-modules/db'
import { jobsTable, type JobRow } from '../db-poll.js'
import { jobLeasesTable, type LeasedJobsSchema } from './schema.js'
import type { RetryFailedJobInput } from './types.js'
import { integrity, lost, safely, JobLeaseError } from './errors.js'
import { nativeJob, now } from './rows.js'
import { retryInput } from './validate.js'

/** Explicit one-attempt escalation only. An ordinary worker still owns the original execution. */
export async function retryFailedJob<S extends LeasedJobsSchema>(tx: PostgresTransaction<S>, value: RetryFailedJobInput): Promise<JobRow | null> {
  getTransactionIdentity(tx)
  const input = retryInput(value)
  return safely(() => tx.transaction(async scoped => {
    const [original] = await scoped.select().from(jobsTable).where(eq(jobsTable.id, input.jobId)).for('update')
    if (!original || ['pending', 'processing', 'completed'].includes(original.status)) return null
    nativeJob(original, 'failed')
    integrity(original.attempts === original.maxAttempts && original.processedAt === null
      && original.failedAt instanceof Date && Number.isFinite(original.failedAt.getTime())
      && original.failedAt.getUTCFullYear() >= 1 && original.failedAt.getUTCFullYear() <= 9999)
    if (original.attempts !== input.expectedAttempts) lost()
    const [lease] = await scoped.select({ jobId: jobLeasesTable.jobId }).from(jobLeasesTable)
      .where(eq(jobLeasesTable.jobId, original.id)).for('update')
    integrity(lease === undefined)
    if (original.maxAttempts >= 32) throw new JobLeaseError('JOB_LEASE_RETRY_LIMIT')
    const scheduledFor = await now(scoped)
    const [pending] = await scoped.update(jobsTable).set({ status: 'pending', scheduledFor, maxAttempts: original.maxAttempts + 1 })
      .where(and(eq(jobsTable.id, original.id), eq(jobsTable.status, 'failed'), eq(jobsTable.attempts, input.expectedAttempts))).returning()
    integrity(pending !== undefined)
    nativeJob(pending, 'pending')
    integrity(pending.id === original.id && pending.type === original.type && JSON.stringify(pending.payload) === JSON.stringify(original.payload)
      && pending.attempts === original.attempts && pending.maxAttempts === original.maxAttempts + 1
      && pending.createdAt.getTime() === original.createdAt.getTime() && pending.failedAt?.getTime() === original.failedAt.getTime()
      && pending.processedAt === original.processedAt && pending.lastError === original.lastError && pending.scheduledFor.getTime() === scheduledFor.getTime())
    return pending
  }))
}
