import { getTransactionIdentity, type PostgresTransaction } from '@platform-modules/db'
import { claim } from '../db-poll.js'
import { jobLeasesTable, type LeasedJobsSchema } from './schema.js'
import type { ClaimJobLeasesInput, LeasedJob } from './types.js'
import { integrity, safely } from './errors.js'
import { nativeJob, now, leaseView } from './rows.js'
import { claimInput } from './validate.js'

/** Original native SKIP LOCKED claim and its ownership metadata share one commit. */
export async function claimJobLeases<S extends LeasedJobsSchema>(tx: PostgresTransaction<S>, value: ClaimJobLeasesInput): Promise<LeasedJob[]> {
  getTransactionIdentity(tx)
  const input = claimInput(value)
  return safely(() => tx.transaction(async scoped => {
    const jobs = await claim(scoped, { limit: input.limit })
    integrity(jobs.length <= input.limit)
    if (!jobs.length) return []
    const createdAt = await now(scoped), expiresAt = new Date(createdAt.getTime() + input.leaseSeconds * 1000)
    const result: LeasedJob[] = []
    for (const job of jobs) {
      nativeJob(job, 'processing')
      const token = crypto.randomUUID()
      const [saved] = await scoped.insert(jobLeasesTable).values({ jobId: job.id, token, workerId: input.workerId, createdAt, expiresAt })
        .onConflictDoNothing().returning()
      integrity(saved !== undefined && saved.jobId === job.id && saved.token === token && saved.workerId === input.workerId
        && saved.createdAt.getTime() === createdAt.getTime() && saved.expiresAt.getTime() === expiresAt.getTime())
      result.push({ job, lease: leaseView(saved) })
    }
    return result
  }))
}
