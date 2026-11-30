import { sql } from 'drizzle-orm'
import type { Querier } from '@platform-modules/db'
import { jobsSchema } from '../db-poll.js'
import { safely } from './errors.js'

/** Adds lease metadata only; the caller must install the original native jobs schema first. */
export async function pushJobLeasesSchema<S extends typeof jobsSchema>(q: Querier<S>): Promise<void> {
  await safely(async () => {
    await q.execute(sql`SELECT id FROM jobs LIMIT 0`)
    await q.execute(sql`CREATE TABLE IF NOT EXISTS job_lease (
      job_id uuid PRIMARY KEY REFERENCES jobs(id), token uuid NOT NULL, worker_id text NOT NULL,
      created_at timestamptz(3) NOT NULL, expires_at timestamptz(3) NOT NULL,
      CONSTRAINT job_lease_owner_ck CHECK (worker_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'),
      CONSTRAINT job_lease_expiry_ck CHECK (expires_at > created_at)
    )`)
    await q.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS job_lease_token_uq ON job_lease(token)`)
    await q.execute(sql`CREATE INDEX IF NOT EXISTS job_lease_expiry_idx ON job_lease(expires_at,job_id)`)
  })
}
