import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { sql, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { withTransactionIdentity } from '@platform-modules/db'
import { jobsTable } from '@platform-modules/jobs/db-poll'
import { claimJobLeases, renewJobLease, completeLeasedJob, recoverExpiredJobLeases,
  retryFailedJob, failLeasedJob, pushJobLeasesSchema, leasedJobsSchema } from '@platform-modules/jobs/db-poll/leases'
import { startNativeProofDatabase } from '../../../tools/native-financial-proof-db.mjs'

const harness = await startNativeProofDatabase(leasedJobsSchema, async db => {
  await db.execute(sql`CREATE TABLE jobs (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), type text NOT NULL, payload jsonb NOT NULL,
    status text NOT NULL DEFAULT 'pending', scheduled_for timestamptz NOT NULL DEFAULT now(), attempts integer NOT NULL DEFAULT 0,
    max_attempts integer NOT NULL DEFAULT 5, last_error text, created_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz, failed_at timestamptz)`)
  await pushJobLeasesSchema(db)
})
const { db, pool } = harness
const claim = (q, workerId, limit = 1) => q.transaction(tx => claimJobLeases(tx, { workerId, limit, leaseSeconds: 60 }))
let observed = 0
async function job() {
  const [result] = await db.insert(jobsTable).values({ type: 'original-source-event', payload: { sourceId: crypto.randomUUID() } }).returning()
  assert.ok(result)
  return result
}
async function blocked(pids, blocker) {
  const deadline = performance.now() + 5000
  while (performance.now() < deadline) {
    const result = await pool.query(`WITH RECURSIVE waiters(root,pid) AS (
      SELECT unnest($1::int[]),unnest($1::int[]) UNION SELECT root,unnest(pg_blocking_pids(pid)) FROM waiters
    ) SELECT count(DISTINCT root)::integer AS count FROM waiters WHERE pid=$2`, [pids, blocker])
    if (result.rows[0].count === pids.length) return
    await delay(10)
  }
  throw new Error('Expected actual native job row-lock waits on distinct worker connections')
}
async function compete(jobId, operations, inspectLocked) {
  const clients = [], outcomes = []
  let holder, open = false
  try {
    holder = await pool.connect(); clients.push(holder)
    await holder.query('BEGIN'); open = true
    await holder.query('SELECT id FROM jobs WHERE id=$1 FOR UPDATE', [jobId])
    const holderPid = (await holder.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
    const pids = []
    for (const operation of operations) {
      const client = await pool.connect(); clients.push(client)
      pids.push((await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid)
      outcomes.push(operation(withTransactionIdentity(drizzle(client, { schema: leasedJobsSchema })))
        .then(value => ({ ok: true, value }), error => ({ ok: false, error })))
    }
    assert.equal(new Set([holderPid, ...pids]).size, operations.length + 1)
    await blocked(pids, holderPid)
    if (inspectLocked) await inspectLocked()
    await holder.query('COMMIT'); open = false
    observed++
    return await Promise.all(outcomes)
  } finally {
    if (open) await holder.query('ROLLBACK')
    await Promise.allSettled(outcomes)
    for (const client of clients) client.release()
  }
}
try {
  // Native claim's SKIP LOCKED semantics are retained; a held source cannot be stolen.
  const held = await job(), one = await job(), two = await job()
  const clients = []
  let holding = false
  try {
    for (let n = 0; n < 3; n++) clients.push(await pool.connect())
    const pids = await Promise.all(clients.map(client => client.query('SELECT pg_backend_pid() AS pid')))
    assert.equal(new Set(pids.map(result => result.rows[0].pid)).size, 3)
    await clients[0].query('BEGIN'); holding = true
    await clients[0].query('SELECT id FROM jobs WHERE id=$1 FOR UPDATE', [held.id])
    const results = await Promise.all(clients.slice(1).map((client, i) => claim(withTransactionIdentity(drizzle(client, { schema: leasedJobsSchema })), `worker-${i}`)))
    assert.deepEqual(new Set(results.flat().map(item => item.job.id)), new Set([one.id, two.id]))
    assert.equal((await pool.query('SELECT status FROM jobs WHERE id=$1', [held.id])).rows[0].status, 'pending')
    await clients[0].query('COMMIT'); holding = false
    for (const work of results.flat()) await db.transaction(tx => completeLeasedJob(tx, work.lease))
    observed++
  } finally {
    if (holding) await clients[0].query('ROLLBACK')
    for (const client of clients) client.release()
  }
  const [work] = await claim(db, 'held-worker')
  assert.equal(work.job.id, held.id)
  const completed = await compete(work.job.id, [
    q => q.transaction(tx => completeLeasedJob(tx, work.lease)),
    q => q.transaction(tx => completeLeasedJob(tx, work.lease)),
  ])
  assert.equal(completed.filter(result => result.ok).length, 1)
  assert.equal(completed.find(result => !result.ok).error.code, 'JOB_LEASE_LOST')
  assert.deepEqual((await pool.query('SELECT status,attempts FROM jobs WHERE id=$1', [work.job.id])).rows, [{ status: 'completed', attempts: 0 }])

  const renewedJob = await job(), [renewedWork] = await claim(db, 'renew-worker')
  assert.equal(renewedWork.job.id, renewedJob.id)
  const renewals = await compete(renewedJob.id, [
    q => q.transaction(tx => renewJobLease(tx, renewedWork.lease, 120)),
    q => q.transaction(tx => renewJobLease(tx, renewedWork.lease, 5)),
  ])
  assert.ok(renewals.every(result => result.ok), renewals.find(result => !result.ok)?.error)
  const lease = (await pool.query('SELECT token,expires_at FROM job_lease WHERE job_id=$1', [renewedJob.id])).rows[0]
  assert.equal(lease.token, renewedWork.lease.token)
  assert.ok(lease.expires_at.getTime() >= Math.max(...renewals.map(result => result.value.expiresAt.getTime())))
  assert.deepEqual(await db.transaction(tx => recoverExpiredJobLeases(tx, { limit: 10 })), [])
  await db.transaction(tx => completeLeasedJob(tx, renewedWork.lease))

  const abandonedJob = await job(), [abandoned] = await claim(db, 'restarted-worker')
  assert.equal(abandoned.job.id, abandonedJob.id)
  await pool.query(`UPDATE job_lease SET created_at=clock_timestamp()-interval '120 seconds',
    expires_at=clock_timestamp()-interval '1 second' WHERE job_id=$1`, [abandonedJob.id])
  const stale = await compete(abandonedJob.id, [
    q => q.transaction(tx => completeLeasedJob(tx, abandoned.lease)),
    q => q.transaction(tx => renewJobLease(tx, abandoned.lease, 60)),
  ], async () => {
    assert.deepEqual(await db.transaction(tx => recoverExpiredJobLeases(tx, { limit: 1 })), [], 'Recovery must skip an actually locked original job')
  })
  assert.ok(stale.every(result => !result.ok && result.error.code === 'JOB_LEASE_LOST'))
  const recovered = await db.transaction(tx => recoverExpiredJobLeases(tx, { limit: 1 }))
  assert.equal(recovered.length, 1)
  assert.equal(recovered[0].id, abandonedJob.id)
  assert.equal(recovered[0].attempts, 1)
  assert.equal(recovered[0].lastError, 'JOB_LEASE_EXPIRED')
  assert.deepEqual(await db.transaction(tx => recoverExpiredJobLeases(tx, { limit: 1 })), [])
  assert.deepEqual(await claim(db, 'restarted-worker'), [], 'Native retry backoff must remain in force')
  await db.update(jobsTable).set({ scheduledFor: sql`clock_timestamp()-interval '1 second'` }).where(eq(jobsTable.id, abandonedJob.id))
  const [retry] = await claim(db, 'restarted-worker')
  assert.notEqual(retry.lease.token, abandoned.lease.token)
  await assert.rejects(db.transaction(tx => completeLeasedJob(tx, abandoned.lease)), error => error.code === 'JOB_LEASE_LOST')
  await db.transaction(tx => completeLeasedJob(tx, retry.lease))
  assert.equal((await pool.query('SELECT count(*)::integer AS n FROM job_lease')).rows[0].n, 0)
  await pushJobLeasesSchema(db)
  assert.equal(observed, 4)
  console.log('SMOKE PASS: native jobs leased polling public entrypoint, four observed PostgreSQL worker interleavings, actual socket-separated locks, unchanged retry/backoff and stale-attempt fencing')
  const [terminalSource] = await db.insert(jobsTable).values({ type: 'original-reviewed-retry', payload: { original: 'unchanged' }, maxAttempts: 1 }).returning()
  const [terminalWork] = await claim(db, 'terminal-worker')
  assert.equal(terminalWork.job.id, terminalSource.id)
  const failed = await db.transaction(tx => failLeasedJob(tx, terminalWork.lease, 'SOURCE_UNAVAILABLE'))
  const repeated = await compete(failed.id, [
    q => q.transaction(tx => retryFailedJob(tx, { jobId: failed.id, expectedAttempts: 1 })),
    q => q.transaction(tx => retryFailedJob(tx, { jobId: failed.id, expectedAttempts: 1 })),
  ])
  assert.ok(repeated.every(item => item.ok), repeated.find(item => !item.ok)?.error)
  assert.equal(repeated.filter(item => item.value !== null).length, 1)
  const result = repeated.find(item => item.value !== null).value
  assert.deepEqual(result, { ...failed, status: 'pending', maxAttempts: 2, scheduledFor: result.scheduledFor })
  assert.equal((await pool.query('SELECT count(*)::integer AS n FROM job_lease')).rows[0].n, 0)
  const [newWork] = await claim(db, 'reviewed-worker')
  assert.equal(newWork.job.id, failed.id); assert.notEqual(newWork.lease.token, terminalWork.lease.token)
  await assert.rejects(db.transaction(tx => completeLeasedJob(tx, terminalWork.lease)), error => error.code === 'JOB_LEASE_LOST')
  const failedAgain = await db.transaction(tx => failLeasedJob(tx, newWork.lease, 'STILL_UNAVAILABLE'))
  assert.equal(failedAgain.attempts, 2); assert.equal(failedAgain.maxAttempts, 2)
  await assert.rejects(db.transaction(tx => retryFailedJob(tx, { jobId: failed.id, expectedAttempts: 1 })), error => error.code === 'JOB_LEASE_LOST')
  await assert.rejects(db.transaction(async tx => {
    await retryFailedJob(tx, { jobId: failed.id, expectedAttempts: 2 })
    throw new Error('caller audit rollback')
  }), /caller audit rollback/)
  assert.deepEqual((await db.select().from(jobsTable).where(eq(jobsTable.id, failed.id)))[0], failedAgain)
  await db.transaction(tx => retryFailedJob(tx, { jobId: failed.id, expectedAttempts: 2 }))
  const [finalWork] = await claim(db, 'reviewed-worker')
  await db.transaction(tx => completeLeasedJob(tx, finalWork.lease))
  assert.equal(await db.transaction(tx => retryFailedJob(tx, { jobId: failed.id, expectedAttempts: 2 })), null)
  assert.equal(observed, 5)
  console.log('SMOKE PASS: native original failed-job explicit escalation, two observed competing reviewers grant one attempt, immutable payload/history, stale-review fencing, caller audit rollback and no retry after completion')

} finally { await harness.stop() }
