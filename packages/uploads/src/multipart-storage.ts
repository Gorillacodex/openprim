import type { PutOptions, PutResult, StorageBody } from './storage'

/** Durable host-owned reference, not proof that an upload still exists. */
export interface MultipartUploadReference {
  readonly key: string
  readonly uploadId: string
}

/** Preserve the provider's opaque receipt exactly for completion. */
export interface MultipartUploadedPart {
  readonly partNumber: number
  readonly etag: string
}

/** Optional storage capability. Host owns authentication, reservations, actual
 * byte limits, part-size policy, expiry, recovery and adoption into its schema.
 * Calls are not retried implicitly, and failed completion never implies abort.
 */
export interface MultipartStorageAdapter {
  create(key: string, options?: PutOptions): Promise<MultipartUploadReference>
  uploadPart(reference: MultipartUploadReference, partNumber: number, body: StorageBody): Promise<MultipartUploadedPart>
  complete(reference: MultipartUploadReference, parts: readonly MultipartUploadedPart[]): Promise<PutResult>
  abort(reference: MultipartUploadReference): Promise<void>
}

export type MultipartStorageOperation = 'create' | 'uploadPart' | 'complete' | 'abort'
export type MultipartStorageErrorCode = 'invalid_reference' | 'invalid_part' | 'invalid_completion' | 'capacity_exceeded' | 'backend'

export interface MultipartStorageErrorShape {
  readonly isMultipartStorageError: true
  readonly code: MultipartStorageErrorCode
  readonly operation: MultipartStorageOperation
  readonly message: string
}

export class MultipartStorageError extends Error implements MultipartStorageErrorShape {
  readonly isMultipartStorageError = true as const
  constructor(
    readonly code: MultipartStorageErrorCode,
    readonly operation: MultipartStorageOperation,
    message: string,
  ) {
    super(message)
    this.name = 'MultipartStorageError'
  }
}

/** Structural across duplicated package copies; never use instanceof at a seam. */
export function isMultipartStorageError(value: unknown): value is MultipartStorageErrorShape {
  if (typeof value !== 'object' || value === null) return false
  const error = value as Partial<MultipartStorageErrorShape>
  return error.isMultipartStorageError === true && typeof error.message === 'string'
    && ['invalid_reference', 'invalid_part', 'invalid_completion', 'capacity_exceeded', 'backend'].includes(error.code ?? '')
    && ['create', 'uploadPart', 'complete', 'abort'].includes(error.operation ?? '')
}
