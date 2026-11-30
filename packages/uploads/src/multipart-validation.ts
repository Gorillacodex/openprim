import { assertExactStorageKey } from './storage'
import { MultipartStorageError, type MultipartStorageOperation, type MultipartUploadReference, type MultipartUploadedPart } from './multipart-storage'

export function keyFor(key: string, operation: MultipartStorageOperation): string {
  try {
    if (typeof key !== 'string') throw new Error('invalid key')
    assertExactStorageKey(key)
  } catch {
    throw new MultipartStorageError('invalid_reference', operation, 'Multipart upload requires one exact object key')
  }
  return key
}

export function referenceFor(reference: MultipartUploadReference, operation: MultipartStorageOperation): MultipartUploadReference {
  if (!reference || typeof reference.uploadId !== 'string' || !reference.uploadId.trim()) {
    throw new MultipartStorageError('invalid_reference', operation, 'Multipart upload reference is incomplete')
  }
  return { key: keyFor(reference.key, operation), uploadId: reference.uploadId }
}

export function validNumber(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1 && value <= 10_000
}

export function validPart(part: MultipartUploadedPart): boolean {
  return Boolean(part && validNumber(part.partNumber) && typeof part.etag === 'string' && part.etag.trim())
}

