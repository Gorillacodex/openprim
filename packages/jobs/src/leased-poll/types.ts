import type { JobRow } from '../db-poll.js'

export interface JobLease { jobId: string; token: string; workerId: string; expiresAt: Date }
export interface LeasedJob { job: JobRow; lease: JobLease }
export interface JobLeaseTarget { jobId: string; token: string; workerId: string }
export interface ClaimJobLeasesInput { workerId: string; limit: number; leaseSeconds: number }
export interface RecoverJobLeasesInput { limit: number }

export interface RetryFailedJobInput { jobId: string; expectedAttempts: number }
