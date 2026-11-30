import { describe, expect, it, vi } from 'vitest'
import { createMemoryStorage } from './storage-memory'
import { createMemoryMultipartStorage } from './multipart-memory'
import type { MultipartUploadReference } from './multipart-storage'

function fixture(maxBufferedBytes = 32, maxPendingUploads = 2) {
  const objects = createMemoryStorage()
  const multipart = createMemoryMultipartStorage({ storage: objects, maxBufferedBytes, maxPendingUploads })
  return { objects, multipart }
}

describe('bounded memory multipart storage port', () => {
  it('stores pending parts privately and publishes the ordered completed object with metadata', async () => {
    const f = fixture()
    const ref = await f.multipart.create('fixture/document', { contentType: 'text/plain', customMetadata: { scope: 'owned' } })
    const part1 = await f.multipart.uploadPart(ref, 1, new TextEncoder().encode('hello '))
    const part2 = await f.multipart.uploadPart(ref, 2, new Blob(['world']))
    expect(await f.objects.get(ref.key)).toBeNull()
    const receipt = await f.multipart.complete(ref, [part1, part2])
    expect(receipt.key).toBe(ref.key)
    expect(receipt.size).toBe(11)
    const object = await f.objects.get(ref.key)
    expect(await new Response(object!.body).text()).toBe('hello world')
    expect(object?.contentType).toBe('text/plain')
    expect(object?.customMetadata).toEqual({ scope: 'owned' })
    await expect(f.multipart.complete(ref, [part1, part2])).rejects.toMatchObject({ code: 'backend' })
    await expect(f.multipart.abort(ref)).rejects.toMatchObject({ code: 'backend' })
    expect(await f.objects.head(ref.key)).toMatchObject({ size: 11 })
  })

  it('accepts streamed parts without depending on a provider binding shape', async () => {
    const f = fixture()
    const ref = await f.multipart.create('fixture/stream')
    const body = new ReadableStream<Uint8Array>({ start(controller) {
      controller.enqueue(new Uint8Array([1, 2])); controller.enqueue(new Uint8Array([3])); controller.close()
    } })
    const part = await f.multipart.uploadPart(ref, 1, body)
    expect(body.locked).toBe(false)
    expect((await f.multipart.complete(ref, [part])).size).toBe(3)
    expect(new Uint8Array(await new Response((await f.objects.get(ref.key))!.body).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
  })

  it('rejects forged reference ownership without touching the other upload', async () => {
    const f = fixture(); const ref = await f.multipart.create('private/a')
    const part = await f.multipart.uploadPart(ref, 1, new Uint8Array([1]))
    const forged = { ...ref, key: 'private/b' }
    await expect(f.multipart.uploadPart(forged, 1, new Uint8Array([2]))).rejects.toMatchObject({ code: 'backend' })
    await expect(f.multipart.abort(forged)).rejects.toMatchObject({ code: 'backend' })
    expect((await f.multipart.complete(ref, [part])).size).toBe(1)
  })

  it('bounds pending uploads and releases the reservation on explicit abort', async () => {
    const f = fixture(32, 1); const ref = await f.multipart.create('a')
    await expect(f.multipart.create('b')).rejects.toMatchObject({ code: 'capacity_exceeded', operation: 'create' })
    await f.multipart.abort(ref)
    expect(await f.multipart.create('b')).toMatchObject({ key: 'b' })
    expect(await f.objects.head('a')).toBeNull()
  })

  it('charges aggregate retained bytes across uploads and returns capacity on abort', async () => {
    const f = fixture(4); const a = await f.multipart.create('a'), b = await f.multipart.create('b')
    await f.multipart.uploadPart(a, 1, new Uint8Array([1, 2, 3]))
    await expect(f.multipart.uploadPart(b, 1, new Uint8Array([4, 5]))).rejects.toMatchObject({ code: 'capacity_exceeded' })
    await f.multipart.abort(a)
    const part = await f.multipart.uploadPart(b, 1, new Uint8Array([4, 5]))
    expect((await f.multipart.complete(b, [part])).size).toBe(2)
  })

  it('cancels an oversized stream and releases previously charged chunks', async () => {
    const f = fixture(3); const ref = await f.multipart.create('a')
    const cancel = vi.fn(); let count = 0
    const body = new ReadableStream<Uint8Array>({ pull(controller) { controller.enqueue(new Uint8Array([++count, 0])) }, cancel }, { highWaterMark: 0 })
    await expect(f.multipart.uploadPart(ref, 1, body)).rejects.toMatchObject({ code: 'capacity_exceeded' })
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(body.locked).toBe(false)
    const part = await f.multipart.uploadPart(ref, 1, new Uint8Array([1, 2, 3]))
    expect((await f.multipart.complete(ref, [part])).size).toBe(3)
  })

  it('rejects stale receipts after an acknowledged part replacement', async () => {
    const f = fixture(); const ref = await f.multipart.create('a')
    const old = await f.multipart.uploadPart(ref, 1, new Uint8Array([1]))
    const current = await f.multipart.uploadPart(ref, 1, new Uint8Array([2]))
    expect(current.etag).not.toBe(old.etag)
    await expect(f.multipart.complete(ref, [old])).rejects.toMatchObject({ code: 'backend' })
    expect(await f.objects.get(ref.key)).toBeNull()
    await f.multipart.complete(ref, [current])
    expect(new Uint8Array(await new Response((await f.objects.get(ref.key))!.body).arrayBuffer())).toEqual(new Uint8Array([2]))
  })

  it('retains parts when completion fails instead of automatically aborting them', async () => {
    const objects = createMemoryStorage()
    const put = vi.spyOn(objects, 'put').mockRejectedValueOnce(new Error('private backend context'))
    const multipart = createMemoryMultipartStorage({ storage: objects, maxBufferedBytes: 10, maxPendingUploads: 1 })
    const ref = await multipart.create('a'), part = await multipart.uploadPart(ref, 1, new Uint8Array([1]))
    await expect(multipart.complete(ref, [part])).rejects.toMatchObject({ code: 'backend', operation: 'complete', message: 'Memory multipart complete was not acknowledged' })
    expect(put).toHaveBeenCalledTimes(1)
    expect((await multipart.complete(ref, [part])).size).toBe(1)
    expect(put).toHaveBeenCalledTimes(2)
  })

  it('does not permit an abort or replacement during uncertain completion', async () => {
    const f = fixture()
    let release!: () => void
    const originalPut = f.objects.put
    vi.spyOn(f.objects, 'put').mockImplementation(async (...args) => { await new Promise<void>(resolve => { release = resolve }); return originalPut(...args) })
    const ref = await f.multipart.create('a'), part = await f.multipart.uploadPart(ref, 1, new Uint8Array([1]))
    const completion = f.multipart.complete(ref, [part])
    await expect(f.multipart.abort(ref)).rejects.toMatchObject({ code: 'backend', operation: 'abort' })
    await expect(f.multipart.uploadPart(ref, 1, new Uint8Array([2]))).rejects.toMatchObject({ code: 'backend' })
    release(); expect((await completion).size).toBe(1)
  })

  it('rejects concurrent part writes without corrupting acknowledged data', async () => {
    const f = fixture(); const ref = await f.multipart.create('a')
    let finish!: () => void
    const body = new ReadableStream<Uint8Array>({ start(controller) { finish = () => { controller.enqueue(new Uint8Array([1])); controller.close() } } })
    const first = f.multipart.uploadPart(ref, 1, body)
    await expect(f.multipart.uploadPart(ref, 2, new Uint8Array([2]))).rejects.toMatchObject({ code: 'backend' })
    finish(); const part = await first
    expect((await f.multipart.complete(ref, [part])).size).toBe(1)
  })

  it('survives a source stream rejection without reserving bytes forever', async () => {
    const f = fixture(1); const ref = await f.multipart.create('a')
    const body = new ReadableStream<Uint8Array>({ start(controller) { controller.error(new Error('private stream failure')) } })
    await expect(f.multipart.uploadPart(ref, 1, body)).rejects.toMatchObject({ code: 'backend' })
    const part = await f.multipart.uploadPart(ref, 1, new Uint8Array([1]))
    expect((await f.multipart.complete(ref, [part])).size).toBe(1)
  })

  it('validates the same public key, part and completion contract', async () => {
    const f = fixture()
    await expect(f.multipart.create('prefix/')).rejects.toMatchObject({ code: 'invalid_reference' })
    await expect(f.multipart.abort(null as unknown as MultipartUploadReference)).rejects.toMatchObject({ code: 'invalid_reference' })
    const ref = await f.multipart.create('a')
    await expect(f.multipart.uploadPart(ref, 0, new Uint8Array())).rejects.toMatchObject({ code: 'invalid_part' })
    const part = await f.multipart.uploadPart(ref, 1, new Uint8Array([1]))
    await expect(f.multipart.complete(ref, [])).rejects.toMatchObject({ code: 'invalid_completion' })
    await expect(f.multipart.complete(ref, [part, part])).rejects.toMatchObject({ code: 'invalid_completion' })
    await f.multipart.abort(ref)
  })

  it.each([0, -1, NaN, Infinity, 1.5])('rejects invalid memory capacity %s', cap => {
    const storage = createMemoryStorage()
    expect(() => createMemoryMultipartStorage({ storage, maxBufferedBytes: cap, maxPendingUploads: 1 })).toThrow()
    expect(() => createMemoryMultipartStorage({ storage, maxBufferedBytes: 1, maxPendingUploads: cap })).toThrow()
  })
})
