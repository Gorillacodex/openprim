import { StorageError } from './storage.js'

export interface R2HttpMetadata {
  contentType?: string
  cacheControl?: string
}

export interface R2PutOptions {
  httpMetadata?: R2HttpMetadata
  customMetadata?: Record<string, string>
}

export interface R2PutResult {
  key: string
  size: number
  etag: string
  /** Optional opaque generation issued by the backend for this write. */
  version?: string
}

export interface R2PutBucket {
  put(
    key: string,
    value: ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob,
    options?: R2PutOptions,
  ): Promise<R2PutResult>
}

/** Thin adapter over the native Workers `R2Bucket.put` binding. */
export async function putObject(
  bucket: R2PutBucket,
  key: string,
  body: ReadableStream | ArrayBuffer | ArrayBufferView | string | null | Blob,
  opts?: R2PutOptions,
): Promise<R2PutResult> {
  const result = await bucket.put(key, body, opts)
  if (typeof result !== 'object' || result === null || Array.isArray(result) ||
      ('version' in result && (typeof result.version !== 'string' || result.version.length === 0))) {
    throw new StorageError('backend', 'Storage backend returned invalid generation metadata')
  }
  return result
}
