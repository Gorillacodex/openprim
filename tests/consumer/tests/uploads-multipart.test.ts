import { describe, expect, it } from 'vitest'
import type { MultipartStorageAdapter } from '@platform-modules/uploads/multipart-storage'
import { createMemoryMultipartStorage } from '@platform-modules/uploads/multipart-memory'
import { createMemoryStorage } from '@platform-modules/uploads/storage-memory'

/** Consumer-owned flow uses only the neutral port. A host would durably record
 * actor, parent, quota reservation and receipts rather than returning these in
 * an unauthenticated endpoint. This fixture deliberately has no HTTP surface.
 */
async function storeDocument(storage: MultipartStorageAdapter) {
  const reference = await storage.create('documents/fixture', { contentType: 'text/plain' })
  const first = await storage.uploadPart(reference, 1, new TextEncoder().encode('first '))
  const second = await storage.uploadPart(reference, 2, new Blob(['second']))
  return storage.complete(reference, [first, second])
}

describe('upload consumer uses the multipart port without provider primitives', () => {
  it('adopts completed bytes through the existing object-storage contract', async () => {
    const objects = createMemoryStorage()
    const uploads = createMemoryMultipartStorage({ storage: objects, maxBufferedBytes: 64, maxPendingUploads: 2 })
    expect(await storeDocument(uploads)).toMatchObject({ key: 'documents/fixture', size: 12 })
    const stored = await objects.get('documents/fixture')
    expect(stored?.contentType).toBe('text/plain')
    expect(await new Response(stored!.body).text()).toBe('first second')
  })
  it('an explicitly abandoned upload is not published as a completed document', async () => {
    const objects = createMemoryStorage()
    const uploads = createMemoryMultipartStorage({ storage: objects, maxBufferedBytes: 64, maxPendingUploads: 1 })
    const reference = await uploads.create('documents/abandoned')
    await uploads.uploadPart(reference, 1, new Uint8Array([1, 2, 3]))
    await uploads.abort(reference)
    expect(await objects.get(reference.key)).toBeNull()
    expect(await uploads.create('documents/new')).toMatchObject({ key: 'documents/new' })
  })
})
