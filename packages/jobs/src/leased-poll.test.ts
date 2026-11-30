import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { createPgliteClient } from '@platform-modules/db/pglite'
import { isTransactionCapabilityError, type PostgresTransaction } from '@platform-modules/db'
import { jobsTable } from './db-poll.js'
import { claimJobLeases, renewJobLease, completeLeasedJob, failLeasedJob, recoverExpiredJobLeases,
  retryFailedJob, pushJobLeasesSchema, jobLeasesTable, leasedJobsSchema, JobLeaseError, isJobLeaseError,
  type JobLease, type LeasedJobsSchema } from './leased-poll.js'

let db: ReturnType<typeof createPgliteClient<typeof leasedJobsSchema>>
beforeAll(async () => {
  db = createPgliteClient({ schema: leasedJobsSchema })
  await db.execute(sql`CREATE TABLE jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), type text NOT NULL, payload jsonb NOT NULL,
    status text NOT NULL DEFAULT 'pending', scheduled_for timestamptz NOT NULL DEFAULT now(), attempts integer NOT NULL DEFAULT 0,
    max_attempts integer NOT NULL DEFAULT 5, last_error text, created_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz, failed_at timestamptz)`)
  await pushJobLeasesSchema(db)
})
beforeEach(async () => { await db.execute(sql`TRUNCATE jobs CASCADE`) })
afterAll(async () => { await db?.$client.close() })
async function queued(overrides: Partial<typeof jobsTable.$inferInsert> = {}) {
  const [row] = await db.insert(jobsTable).values({ type: 'test-work', payload: { sourceId: 'original' }, ...overrides }).returning()
  if (!row) throw new Error('Fixture job missing')
  return row
}
const claim = (workerId = 'worker-a', limit = 1) => db.transaction(tx => claimJobLeases(tx, { workerId, limit, leaseSeconds: 60 }))
async function expired(lease: JobLease) {
  await db.update(jobLeasesTable).set({ createdAt: sql`clock_timestamp() - interval '120 seconds'`,
    expiresAt: sql`clock_timestamp() - interval '1 second'` }).where(eq(jobLeasesTable.jobId, lease.jobId))
}

describe('database job leases over the original poller', () => {
  it('claims native jobs and their exact metadata atomically without running a handler', async () => {
    const original = await queued()
    const [work] = await claim()
    expect(work).toMatchObject({ job: { ...original, status: 'processing' }, lease: { jobId: original.id, workerId: 'worker-a' } })
    expect(work!.lease.token).toMatch(/^[a-f0-9-]{36}$/)
    expect(work!.lease.expiresAt).toBeInstanceOf(Date)
    const [record] = await db.select().from(jobLeasesTable)
    expect(record).toMatchObject({ jobId: original.id, token: work!.lease.token, workerId: 'worker-a' })
    expect(record!.expiresAt.getTime() - record!.createdAt.getTime()).toBe(60000)
    expect(await claim('worker-b')).toEqual([])
  })

  it('bounds copied claim fields before any native claim effect', async () => {
    await queued()
    for (const patch of [{ limit: 0 }, { limit: 101 }, { limit: 1.5 }, { leaseSeconds: 4 }, { leaseSeconds: 3601 },
      { workerId: '' }, { workerId: 'two workers' }, { workerId: 'a'.repeat(129) }]) {
      await expect(db.transaction(tx => claimJobLeases(tx, { workerId: 'worker-a', limit: 1, leaseSeconds: 60, ...patch })))
        .rejects.toMatchObject({ code: 'JOB_LEASE_INVALID_INPUT' })
    }
    const input = { workerId: 'worker-a', limit: 1, leaseSeconds: 60 }
    const result = await db.transaction(tx => {
      const pending = claimJobLeases(tx, input)
      input.workerId = 'worker-b'; input.leaseSeconds = 5; input.limit = 100
      return pending
    })
    expect(result).toHaveLength(1)
    expect(result[0]!.lease.workerId).toBe('worker-a')
    const [record] = await db.select().from(jobLeasesTable)
    expect(record!.expiresAt.getTime() - record!.createdAt.getTime()).toBe(60000)
  })

  it('requires authentic Platform transactions rather than an unbranded database handle', async () => {
    await queued()
    await expect(claimJobLeases(db as unknown as PostgresTransaction<LeasedJobsSchema>, { workerId: 'worker-a', limit: 1, leaseSeconds: 60 }))
      .rejects.toSatisfy(isTransactionCapabilityError)
    expect((await db.select().from(jobsTable))[0]!.status).toBe('pending')
  })

  it('refuses forged tokens and workers without consuming or renewing another claim', async () => {
    await queued()
    const [work] = await claim(), target = work!.lease
    for (const bad of [{ ...target, workerId: 'other' }, { ...target, token: crypto.randomUUID() }, { ...target, jobId: crypto.randomUUID() }]) {
      await expect(db.transaction(tx => completeLeasedJob(tx, bad))).rejects.toMatchObject({ code: 'JOB_LEASE_LOST' })
      await expect(db.transaction(tx => failLeasedJob(tx, bad, 'SOURCE_UNAVAILABLE'))).rejects.toMatchObject({ code: 'JOB_LEASE_LOST' })
      await expect(db.transaction(tx => renewJobLease(tx, bad, 60))).rejects.toMatchObject({ code: 'JOB_LEASE_LOST' })
    }
    expect((await db.select().from(jobsTable))[0]!).toMatchObject({ status: 'processing', attempts: 0, processedAt: null })
    expect(await db.select().from(jobLeasesTable)).toHaveLength(1)
  })

  it('renews only live ownership and never shortens a previously granted lease', async () => {
    await queued()
    const [work] = await claim(), original = work!.lease
    const extended = await db.transaction(tx => renewJobLease(tx, original, 120))
    expect(extended.token).toBe(original.token)
    expect(extended.expiresAt.getTime()).toBeGreaterThan(original.expiresAt.getTime())
    expect(await db.transaction(tx => renewJobLease(tx, extended, 5))).toEqual(extended)
    await expired(original)
    await expect(db.transaction(tx => renewJobLease(tx, original, 120))).rejects.toMatchObject({ code: 'JOB_LEASE_LOST' })
  })

  it('completes through the original native helper and removes only its live metadata', async () => {
    const original = await queued(), [work] = await claim(), target = work!.lease
    await db.transaction(tx => {
      const pending = completeLeasedJob(tx, target)
      target.workerId = 'caller-mutated'; target.token = crypto.randomUUID()
      return pending
    })
    const [row] = await db.select().from(jobsTable).where(eq(jobsTable.id, original.id))
    expect(row).toMatchObject({ status: 'completed', attempts: 0, lastError: null })
    expect(row!.processedAt).toBeInstanceOf(Date)
    expect(await db.select().from(jobLeasesTable)).toHaveLength(0)
    await expect(db.transaction(tx => completeLeasedJob(tx, target))).rejects.toMatchObject({ code: 'JOB_LEASE_LOST' })
  })

  it('requeues a failed owner once using unchanged native attempts and backoff', async () => {
    const original = await queued(), [work] = await claim()
    const failed = await db.transaction(tx => failLeasedJob(tx, work!.lease, 'SOURCE_UNAVAILABLE'))
    expect(failed).toMatchObject({ id: original.id, status: 'pending', attempts: 1, lastError: 'SOURCE_UNAVAILABLE', failedAt: null })
    expect(failed.scheduledFor.getTime()).toBeGreaterThan(original.scheduledFor.getTime() + 110000)
    expect(await db.select().from(jobLeasesTable)).toHaveLength(0)
    expect(await claim()).toEqual([])
    await expect(db.transaction(tx => failLeasedJob(tx, work!.lease, 'SOURCE_UNAVAILABLE'))).rejects.toMatchObject({ code: 'JOB_LEASE_LOST' })
    expect((await db.select().from(jobsTable))[0]!.attempts).toBe(1)
  })

  it('retains the original terminal failure limit without an extra private retry policy', async () => {
    await queued({ attempts: 4, maxAttempts: 5 })
    const [work] = await claim()
    const failed = await db.transaction(tx => failLeasedJob(tx, work!.lease, 'PROVIDER_UNAVAILABLE'))
    expect(failed).toMatchObject({ status: 'failed', attempts: 5, lastError: 'PROVIDER_UNAVAILABLE' })
    expect(failed.failedAt).toBeInstanceOf(Date)
    expect(await claim()).toEqual([])
  })

  it('recovers only abandoned leased processing jobs and charges their original retry once', async () => {
    const legacy = await queued({ status: 'processing' }), expiredRow = await queued(), healthyRow = await queued()
    const jobs = await claim('worker-a', 2)
    const lost = jobs.find(item => item.job.id === expiredRow.id)!
    await expired(lost.lease)
    const result = await db.transaction(tx => recoverExpiredJobLeases(tx, { limit: 1 }))
    expect(result).toHaveLength(1)
    expect(result[0]).toMatchObject({ id: expiredRow.id, status: 'pending', attempts: 1, lastError: 'JOB_LEASE_EXPIRED' })
    expect(await db.transaction(tx => recoverExpiredJobLeases(tx, { limit: 10 }))).toEqual([])
    const rows = await db.select().from(jobsTable)
    expect(rows.find(row => row.id === legacy.id)).toMatchObject({ status: 'processing', attempts: 0 })
    expect(rows.find(row => row.id === healthyRow.id)).toMatchObject({ status: 'processing', attempts: 0 })
    expect(await db.select().from(jobLeasesTable)).toHaveLength(1)
  })

  it('fences an old attempt after expiry and a new claim, including worker ID reuse', async () => {
    await queued()
    const [first] = await claim()
    await expired(first!.lease)
    await expect(db.transaction(tx => completeLeasedJob(tx, first!.lease))).rejects.toMatchObject({ code: 'JOB_LEASE_LOST' })
    await expect(db.transaction(tx => failLeasedJob(tx, first!.lease, 'LATE_ERROR'))).rejects.toMatchObject({ code: 'JOB_LEASE_LOST' })
    await db.transaction(tx => recoverExpiredJobLeases(tx, { limit: 1 }))
    await db.update(jobsTable).set({ scheduledFor: sql`clock_timestamp() - interval '1 second'` }).where(eq(jobsTable.id, first!.job.id))
    const [second] = await claim()
    expect(second!.lease.token).not.toBe(first!.lease.token)
    await expect(db.transaction(tx => completeLeasedJob(tx, first!.lease))).rejects.toMatchObject({ code: 'JOB_LEASE_LOST' })
    await db.transaction(tx => completeLeasedJob(tx, second!.lease))
    expect((await db.select().from(jobsTable))[0]!.attempts).toBe(1)
  })

  it('fails exhausted abandoned attempts rather than retrying forever', async () => {
    await queued({ attempts: 1, maxAttempts: 2 })
    const [work] = await claim()
    await expired(work!.lease)
    const [failed] = await db.transaction(tx => recoverExpiredJobLeases(tx, { limit: 1 }))
    expect(failed).toMatchObject({ status: 'failed', attempts: 2, lastError: 'JOB_LEASE_EXPIRED' })
    expect(failed!.failedAt).toBeInstanceOf(Date)
    expect(await db.select().from(jobLeasesTable)).toHaveLength(0)
  })

  it('rejects malformed target/failure/recovery input before persistence', async () => {
    await queued()
    const [work] = await claim()
    await expect(db.transaction(tx => failLeasedJob(tx, work!.lease, 'secret raw message'))).rejects.toMatchObject({ code: 'JOB_LEASE_INVALID_INPUT' })
    await expect(db.transaction(tx => renewJobLease(tx, work!.lease, Number.NaN))).rejects.toMatchObject({ code: 'JOB_LEASE_INVALID_INPUT' })
    await expect(db.transaction(tx => completeLeasedJob(tx, { ...work!.lease, token: 'not-uuid' }))).rejects.toMatchObject({ code: 'JOB_LEASE_INVALID_INPUT' })
    await expect(db.transaction(tx => recoverExpiredJobLeases(tx, { limit: 0 }))).rejects.toMatchObject({ code: 'JOB_LEASE_INVALID_INPUT' })
    expect((await db.select().from(jobsTable))[0]!).toMatchObject({ status: 'processing', attempts: 0 })
  })

  it('rolls back the native claim if its lease cannot be persisted', async () => {
    await queued()
    await db.execute(sql`CREATE FUNCTION reject_lease() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'private storage failure'; END $$`)
    await db.execute(sql`CREATE TRIGGER reject_lease BEFORE INSERT ON job_lease FOR EACH ROW EXECUTE FUNCTION reject_lease()`)
    try {
      await expect(claim()).rejects.toMatchObject({ code: 'JOB_LEASE_INTEGRITY', message: 'JOB_LEASE_INTEGRITY' })
      expect((await db.select().from(jobsTable))[0]!.status).toBe('pending')
      expect(await db.select().from(jobLeasesTable)).toHaveLength(0)
    } finally {
      await db.execute(sql`DROP TRIGGER reject_lease ON job_lease`)
      await db.execute(sql`DROP FUNCTION reject_lease()`)
    }
    expect(await claim()).toHaveLength(1)
  })

  it('rolls native completion back when metadata removal fails', async () => {
    await queued()
    const [work] = await claim()
    await db.execute(sql`CREATE FUNCTION reject_lease_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'private delete failure'; END $$`)
    await db.execute(sql`CREATE TRIGGER reject_lease_delete BEFORE DELETE ON job_lease FOR EACH ROW EXECUTE FUNCTION reject_lease_delete()`)
    try {
      await expect(db.transaction(tx => completeLeasedJob(tx, work!.lease))).rejects.toMatchObject({ code: 'JOB_LEASE_INTEGRITY' })
      expect((await db.select().from(jobsTable))[0]!.status).toBe('processing')
      expect(await db.select().from(jobLeasesTable)).toHaveLength(1)
    } finally {
      await db.execute(sql`DROP TRIGGER reject_lease_delete ON job_lease`)
      await db.execute(sql`DROP FUNCTION reject_lease_delete()`)
    }
    await db.transaction(tx => completeLeasedJob(tx, work!.lease))
  })

  it('checks live expiry again after native completion rather than only before its await', async () => {
    await queued()
    const [work] = await claim()
    await db.execute(sql`CREATE FUNCTION expire_during_completion() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      UPDATE job_lease SET created_at=clock_timestamp()-interval '120 seconds', expires_at=clock_timestamp()-interval '1 second' WHERE job_id=NEW.id;
      RETURN NEW; END $$`)
    await db.execute(sql`CREATE TRIGGER expire_during_completion BEFORE UPDATE ON jobs FOR EACH ROW WHEN (NEW.status='completed') EXECUTE FUNCTION expire_during_completion()`)
    try {
      await expect(db.transaction(tx => completeLeasedJob(tx, work!.lease))).rejects.toMatchObject({ code: 'JOB_LEASE_LOST' })
      expect((await db.select().from(jobsTable))[0]!).toMatchObject({ status: 'processing', processedAt: null })
      expect((await db.select().from(jobLeasesTable))[0]!.expiresAt).toEqual(work!.lease.expiresAt)
    } finally {
      await db.execute(sql`DROP TRIGGER expire_during_completion ON jobs`)
      await db.execute(sql`DROP FUNCTION expire_during_completion()`)
    }
  })

  it('preserves the exact active lease and native job through migration replay', async () => {
    await queued()
    const [work] = await claim()
    const before = await db.select().from(jobLeasesTable)
    await pushJobLeasesSchema(db); await pushJobLeasesSchema(db)
    expect(await db.select().from(jobLeasesTable)).toEqual(before)
    expect((await db.select().from(jobsTable))[0]).toEqual(work!.job)
  })

  it('exports a stable safe structural error identity', () => {
    const error = new JobLeaseError('JOB_LEASE_INVALID_INPUT', 'limit')
    expect(isJobLeaseError(error)).toBe(true)
    expect(isJobLeaseError({ name: error.name, code: error.code, message: error.message, httpStatus: error.httpStatus })).toBe(true)
    expect(isJobLeaseError({ name: error.name, code: error.code, message: 'raw database failure', httpStatus: error.httpStatus })).toBe(false)
    expect(isJobLeaseError({ name: error.name, code: 'OTHER', message: 'OTHER', httpStatus: 422 })).toBe(false)
    expect(isJobLeaseError(null)).toBe(false)
  })
})


describe('explicit original terminal job retry', () => {
  it('grants one deliberate attempt without resetting source or failure history and completes through a new native lease', async () => {
    const original = await queued({ maxAttempts: 1 }), [work] = await claim()
    const failed = await db.transaction(tx => failLeasedJob(tx, work!.lease, 'SOURCE_UNAVAILABLE'))
    expect(failed.status).toBe('failed')
    const pending = await db.transaction(tx => retryFailedJob(tx, { jobId: original.id, expectedAttempts: 1 }))
    expect(pending).toMatchObject({ ...failed, status: 'pending', maxAttempts: 2, scheduledFor: expect.any(Date) })
    expect(pending!.scheduledFor.getTime()).toBeGreaterThanOrEqual(failed.scheduledFor.getTime())
    expect(await db.select().from(jobLeasesTable)).toEqual([])
    expect(await db.transaction(tx => retryFailedJob(tx, { jobId: original.id, expectedAttempts: 1 }))).toBeNull()
    const [next] = await claim('after-explicit-review')
    expect(next!.job.attempts).toBe(1); expect(next!.lease.token).not.toBe(work!.lease.token)
    await expect(db.transaction(tx => completeLeasedJob(tx, work!.lease))).rejects.toMatchObject({ code: 'JOB_LEASE_LOST' })
    await db.transaction(tx => completeLeasedJob(tx, next!.lease))
    expect(await db.transaction(tx => retryFailedJob(tx, { jobId: original.id, expectedAttempts: 1 }))).toBeNull()
    expect((await db.select().from(jobsTable))[0]).toMatchObject({ id: original.id, attempts: 1, maxAttempts: 2, status: 'completed' })
  })
  it('refuses stale review, the original absolute ceiling and malformed identifiers without changing the terminal job', async () => {
    await queued({ attempts: 31, maxAttempts: 32 }); const [work] = await claim()
    const original = await db.transaction(tx => failLeasedJob(tx, work!.lease, 'EXHAUSTED'))
    await expect(db.transaction(tx => retryFailedJob(tx, { jobId: original.id, expectedAttempts: 31 }))).rejects.toMatchObject({ code: 'JOB_LEASE_LOST' })
    await expect(db.transaction(tx => retryFailedJob(tx, { jobId: original.id, expectedAttempts: 32 }))).rejects.toMatchObject({ code: 'JOB_LEASE_RETRY_LIMIT', httpStatus: 409 })
    for (const input of [{ jobId: '', expectedAttempts: 1 }, { jobId: original.id, expectedAttempts: 0 },
      { jobId: original.id, expectedAttempts: 1.5 }, { jobId: original.id, expectedAttempts: 33 }]) {
      await expect(db.transaction(tx => retryFailedJob(tx, input))).rejects.toMatchObject({ code: 'JOB_LEASE_INVALID_INPUT' })
    }
    expect((await db.select().from(jobsTable))[0]).toEqual(original)
    expect(await db.transaction(tx => retryFailedJob(tx, { jobId: crypto.randomUUID(), expectedAttempts: 1 }))).toBeNull()
  })
  it('rolls back explicit retry with its caller and refuses expired capability or a residual terminal lease', async () => {
    await queued({ maxAttempts: 1 }); const [work] = await claim()
    const original = await db.transaction(tx => failLeasedJob(tx, work!.lease, 'SOURCE_UNAVAILABLE'))
    await expect(db.transaction(async tx => {
      await retryFailedJob(tx, { jobId: original.id, expectedAttempts: 1 })
      throw new Error('audit failed')
    })).rejects.toThrow('audit failed')
    expect((await db.select().from(jobsTable))[0]).toEqual(original)
    let retained!: PostgresTransaction<LeasedJobsSchema>
    await db.transaction(async tx => { retained = tx })
    await expect(retryFailedJob(retained, { jobId: original.id, expectedAttempts: 1 })).rejects.toSatisfy(isTransactionCapabilityError)
    await db.insert(jobLeasesTable).values({ jobId: original.id, workerId: 'original-worker', token: crypto.randomUUID(),
      createdAt: new Date(), expiresAt: new Date(Date.now() + 60000) })
    await expect(db.transaction(tx => retryFailedJob(tx, { jobId: original.id, expectedAttempts: 1 }))).rejects.toMatchObject({ code: 'JOB_LEASE_INTEGRITY' })
    expect((await db.select().from(jobsTable))[0]).toEqual(original)
    expect(await db.select().from(jobLeasesTable)).toHaveLength(1)
  })
})
