import { sql } from 'drizzle-orm'
import { check, index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { jobsSchema, jobsTable } from '../db-poll.js'

export const jobLeasesTable = pgTable('job_lease', {
  jobId: uuid('job_id').primaryKey().references(() => jobsTable.id),
  token: uuid('token').notNull(), workerId: text('worker_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true, precision: 3 }).notNull(),
}, table => [
  uniqueIndex('job_lease_token_uq').on(table.token), index('job_lease_expiry_idx').on(table.expiresAt, table.jobId),
  check('job_lease_owner_ck', sql`${table.workerId} ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$'`),
  check('job_lease_expiry_ck', sql`${table.expiresAt} > ${table.createdAt}`),
])
export const leasedJobsSchema = { ...jobsSchema, jobLeases: jobLeasesTable }
export type LeasedJobsSchema = typeof leasedJobsSchema
