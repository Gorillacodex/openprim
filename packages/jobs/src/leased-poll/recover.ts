import { and, asc, eq, exists, lte, sql } from 'drizzle-orm'
import { getTransactionIdentity, type PostgresTransaction } from '@platform-modules/db'
import { jobsTable, requeueAfterFailure, type JobRow } from '../db-poll.js'
import { jobLeasesTable, type LeasedJobsSchema } from './schema.js'
import type { RecoverJobLeasesInput } from './types.js'
import { integrity, safely } from './errors.js'
import { failedResult, key, leaseView, nativeJob } from './rows.js'
import { recovery } from './validate.js'

/** Expired ownership authorizes one original native failure/retry, never a new provider call. */
export async function recoverExpiredJobLeases<S extends LeasedJobsSchema>(tx: PostgresTransaction<S>, value: RecoverJobLeasesInput): Promise<JobRow[]> {
  getTransactionIdentity(tx)
  const input = recovery(value)
  return safely(() => tx.transaction(async scoped => {
    const candidates = await scoped.select().from(jobsTable).where(and(eq(jobsTable.status, 'processing'), exists(sql`(
      SELECT ${jobLeasesTable.jobId} FROM ${jobLeasesTable} WHERE ${and(eq(jobLeasesTable.jobId, jobsTable.id), lte(jobLeasesTable.expiresAt, sql`clock_timestamp()`))}
    )`))).orderBy(asc(jobsTable.scheduledFor), asc(jobsTable.id)).limit(input.limit).for('update', { skipLocked: true })
    const result: JobRow[] = []
    for (const job of candidates) {
      const [lease] = await scoped.select().from(jobLeasesTable)
        .where(and(eq(jobLeasesTable.jobId, job.id), lte(jobLeasesTable.expiresAt, sql`clock_timestamp()`))).for('update')
      if (!lease) continue
      nativeJob(job, 'processing'); leaseView(lease)
      const requeued = await requeueAfterFailure(scoped, job.id, 'JOB_LEASE_EXPIRED')
      failedResult(job, requeued, 'JOB_LEASE_EXPIRED')
      const [removed] = await scoped.delete(jobLeasesTable).where(and(key(lease), lte(jobLeasesTable.expiresAt, sql`clock_timestamp()`)))
        .returning({ jobId: jobLeasesTable.jobId })
      integrity(removed?.jobId === job.id)
      result.push(requeued)
    }
    return result
  }))
}
