import { describe, expect, it, vi } from 'vitest'
import { putObject } from './r2-binding'

describe('@platform-modules/uploads/r2-binding', () => {
  it('calls bucket.put with the exact key and options', async () => {
    const put = vi.fn(async () => ({ key: 'a/b.txt', size: 3, etag: 'etag-1' }))
    const bucket = { put }

    const body = new Uint8Array([1, 2, 3])
    const opts = { httpMetadata: { contentType: 'text/plain' }, customMetadata: { source: 'harness' } }
    const result = await putObject(bucket, 'a/b.txt', body, opts)

    expect(put).toHaveBeenCalledWith('a/b.txt', body, opts)
    expect(result.etag).toBe('etag-1')
  })
})

describe('native put generations', () => {
  it('returns the exact backend acknowledgement with its optional opaque version', async () => {
    const native = { key: 'a/b.txt', size: 3, etag: 'same-etag', version: 'native/write+1=' }
    const put = vi.fn().mockResolvedValue(native)
    const body = new ReadableStream<Uint8Array>({}, { highWaterMark: 0 })
    expect(await putObject({ put }, native.key, body)).toBe(native)
    expect(put).toHaveBeenCalledExactlyOnceWith(native.key, body, undefined)
    expect(body.locked).toBe(false)
  })

  it.each([undefined, '', null, 0, false, { secret: 'private' }])('rejects invalid native versions without exposing them: %j', async version => {
    const put = vi.fn().mockResolvedValue({ key: 'a/b.txt', size: 3, etag: 'etag', version })
    await expect(putObject({ put }, 'a/b.txt', null)).rejects.toMatchObject({
      isStorageError: true, code: 'backend', message: 'Storage backend returned invalid generation metadata',
    })
    expect(put).toHaveBeenCalledTimes(1)
  })

  it('keeps absence absent and propagates existing native failures unchanged', async () => {
    const native = { key: 'a/b.txt', size: 0, etag: 'etag' }
    const put = vi.fn().mockResolvedValue(native)
    const result = await putObject({ put }, native.key, null)
    expect(result).toBe(native)
    expect(result).not.toHaveProperty('version')
    const failure = new Error('native failure')
    put.mockRejectedValue(failure)
    await expect(putObject({ put }, native.key, null)).rejects.toBe(failure)
    expect(put).toHaveBeenCalledTimes(2)
  })
})

describe('malformed native put acknowledgement shapes', () => {
  it.each([null, undefined, false, 0, 'private-invalid-ack', []])('fails safely without cancelling the caller body: %j', async acknowledgement => {
    const put = vi.fn().mockResolvedValue(acknowledgement)
    const cancel = vi.fn()
    const body = new ReadableStream<Uint8Array>({ cancel }, { highWaterMark: 0 })
    await expect(putObject({ put }, 'media/x', body)).rejects.toMatchObject({
      isStorageError: true, code: 'backend', message: 'Storage backend returned invalid generation metadata',
    })
    expect(put).toHaveBeenCalledExactlyOnceWith('media/x', body, undefined)
    expect(cancel).not.toHaveBeenCalled()
    expect(body.locked).toBe(false)
  })
})
