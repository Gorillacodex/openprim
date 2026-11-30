import type { PutOptions, PutResult, StorageAdapter, StorageBody } from './storage'
import {
  MultipartStorageError, isMultipartStorageError, type MultipartStorageAdapter, type MultipartStorageOperation,
  type MultipartUploadReference, type MultipartUploadedPart,
} from './multipart-storage'
import { keyFor, referenceFor, validNumber, validPart } from './multipart-validation'

interface StoredPart extends MultipartUploadedPart { bytes: Uint8Array }
interface PendingUpload {
  key: string
  options?: PutOptions
  parts: Map<number, StoredPart>
  busy: boolean
}

/** Bounded single-process test double, not a persistent upload coordinator. */
export function createMemoryMultipartStorage(options: {
  storage: StorageAdapter
  maxBufferedBytes: number
  maxPendingUploads: number
}): MultipartStorageAdapter {
  if (!options || !options.storage || typeof options.storage.put !== 'function' ||
      !Number.isSafeInteger(options.maxBufferedBytes) || options.maxBufferedBytes < 1 ||
      !Number.isSafeInteger(options.maxPendingUploads) || options.maxPendingUploads < 1) {
    throw new MultipartStorageError('invalid_reference', 'create', 'Memory multipart storage requires a storage port and positive integer bounds')
  }
  const uploads = new Map<string, PendingUpload>()
  let buffered = 0
  let sequence = 0

  function lookup(ref: MultipartUploadReference, operation: MultipartStorageOperation): [MultipartUploadReference, PendingUpload] {
    const reference = referenceFor(ref, operation)
    const upload = uploads.get(reference.uploadId)
    if (!upload || upload.key !== reference.key) {
      throw new MultipartStorageError('backend', operation, 'Pending multipart upload is unavailable')
    }
    return [reference, upload]
  }
  function discard(reference: MultipartUploadReference, upload: PendingUpload): void {
    for (const part of upload.parts.values()) buffered -= part.bytes.byteLength
    upload.parts.clear()
    uploads.delete(reference.uploadId)
  }
  function failure(operation: MultipartStorageOperation): MultipartStorageError {
    return new MultipartStorageError('backend', operation, `Memory multipart ${operation} was not acknowledged`)
  }

  return {
    async create(key, opts?: PutOptions) {
      keyFor(key, 'create')
      if (uploads.size >= options.maxPendingUploads) {
        throw new MultipartStorageError('capacity_exceeded', 'create', 'Memory multipart pending-upload capacity exceeded')
      }
      const uploadId = crypto.randomUUID()
      uploads.set(uploadId, { key, options: opts ? { ...opts, customMetadata: opts.customMetadata ? { ...opts.customMetadata } : undefined } : undefined, parts: new Map(), busy: false })
      return { key, uploadId }
    },
    async uploadPart(ref, partNumber, body: StorageBody) {
      const [reference, upload] = lookup(ref, 'uploadPart')
      if (!validNumber(partNumber)) throw new MultipartStorageError('invalid_part', 'uploadPart', 'Multipart part number must be an integer between 1 and 10000')
      if (upload.busy) throw failure('uploadPart')
      upload.busy = true
      let charged = 0
      let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
      try {
        const stream: ReadableStream<Uint8Array> = body instanceof ReadableStream ? body : new Response(body as BodyInit).body!
        reader = stream.getReader()
        const chunks: Uint8Array[] = []
        for (;;) {
          const next = await reader.read()
          if (next.done) break
          if (uploads.get(reference.uploadId) !== upload || !(next.value instanceof Uint8Array)) throw failure('uploadPart')
          if (buffered + next.value.byteLength > options.maxBufferedBytes) {
            throw new MultipartStorageError('capacity_exceeded', 'uploadPart', 'Memory multipart buffered-byte capacity exceeded')
          }
          buffered += next.value.byteLength
          charged += next.value.byteLength
          chunks.push(next.value.slice())
        }
        if (uploads.get(reference.uploadId) !== upload) throw failure('uploadPart')
        const bytes = new Uint8Array(charged)
        let offset = 0
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
        const previous = upload.parts.get(partNumber)
        if (previous) buffered -= previous.bytes.byteLength
        const receipt = { partNumber, etag: `memory-part-${++sequence}` }
        upload.parts.set(partNumber, { ...receipt, bytes })
        charged = 0 // Retained by upload.parts until replacement, completion or abort.
        return receipt
      } catch (error) {
        await reader?.cancel().catch(() => undefined)
        if (isMultipartStorageError(error) && error.code === 'capacity_exceeded') throw error
        throw failure('uploadPart')
      } finally {
        buffered -= charged
        upload.busy = false
        reader?.releaseLock()
      }
    },
    async complete(ref, parts) {
      const [reference, upload] = lookup(ref, 'complete')
      if (upload.busy) throw failure('complete')
      if (!Array.isArray(parts) || !parts.length || parts.length > 10_000) {
        throw new MultipartStorageError('invalid_completion', 'complete', 'Multipart completion requires a bounded nonempty part list')
      }
      let previous = 0
      const selected: StoredPart[] = []
      for (const part of parts) {
        if (!validPart(part) || part.partNumber <= previous) {
          throw new MultipartStorageError('invalid_completion', 'complete', 'Multipart completion requires unique increasing part numbers and exact receipts')
        }
        const stored = upload.parts.get(part.partNumber)
        if (!stored || stored.etag !== part.etag) throw failure('complete')
        selected.push(stored)
        previous = part.partNumber
      }
      upload.busy = true
      const expectedSize = selected.reduce((sum, part) => sum + part.bytes.byteLength, 0)
      let offset = 0
      const stream = new ReadableStream<Uint8Array>({ pull(controller) {
        const part = selected[offset++]
        if (part) controller.enqueue(part.bytes.slice())
        else controller.close()
      } })
      try {
        const object: PutResult = await options.storage.put(reference.key, stream, upload.options)
        if (!object || object.key !== reference.key || object.size !== expectedSize || typeof object.etag !== 'string' || !object.etag.trim()) throw failure('complete')
        discard(reference, upload)
        return { key: object.key, size: object.size, etag: object.etag }
      } catch { throw failure('complete') }
      finally { upload.busy = false }
    },
    async abort(ref) {
      const [reference, upload] = lookup(ref, 'abort')
      // Preserve in-flight completion: its external result may already exist.
      if (upload.busy) throw failure('abort')
      discard(reference, upload)
    },
  }
}
