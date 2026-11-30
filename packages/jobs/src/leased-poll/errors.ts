import { isTransactionCapabilityError } from '@platform-modules/db'

const statuses = { JOB_LEASE_INVALID_INPUT: 422, JOB_LEASE_LOST: 409, JOB_LEASE_INTEGRITY: 500, JOB_LEASE_RETRY_LIMIT: 409 } as const
export type JobLeaseErrorCode = keyof typeof statuses
export class JobLeaseError extends Error {
  override readonly name = 'JobLeaseError'
  readonly httpStatus: number
  constructor(readonly code: JobLeaseErrorCode, readonly field?: string) { super(code); this.httpStatus = statuses[code] }
}
export function isJobLeaseError(error: unknown): error is JobLeaseError {
  if (!error || typeof error !== 'object') return false
  const value = error as Record<string, unknown>
  return value.name === 'JobLeaseError' && typeof value.code === 'string' && Object.hasOwn(statuses, value.code)
    && value.message === value.code && value.httpStatus === statuses[value.code as JobLeaseErrorCode]
}
export function invalid(field: string): never { throw new JobLeaseError('JOB_LEASE_INVALID_INPUT', field) }
export function lost(): never { throw new JobLeaseError('JOB_LEASE_LOST') }
export function integrity(condition: boolean): asserts condition { if (!condition) throw new JobLeaseError('JOB_LEASE_INTEGRITY') }
export async function safely<T>(work: () => Promise<T>): Promise<T> {
  try { return await work() }
  catch (error) {
    if (isJobLeaseError(error) || isTransactionCapabilityError(error)) throw error
    throw new JobLeaseError('JOB_LEASE_INTEGRITY')
  }
}
