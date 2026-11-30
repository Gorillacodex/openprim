import { describe, expect, it, vi } from 'vitest'
import {
  assertExactStorageKey,
  assertPresignExpiry,
  isStorageError,
  StorageError,
  type StorageErrorCode,
  type ObjectStorageAdapter,
  type StorageObject,
} from './storage'

describe('@platform-modules/uploads/storage', () => {
  describe('isStorageError', () => {
    it('returns true for a StorageError instance', () => {
      expect(isStorageError(new StorageError('backend', 'x'))).toBe(true)
    })

    it('returns true for a plain structural object', () => {
      expect(isStorageError({ isStorageError: true, code: 'backend', message: 'x' })).toBe(true)
    })

    it('returns false for non-storage errors and non-objects', () => {
      expect(isStorageError(new Error('x'))).toBe(false)
      expect(isStorageError(null)).toBe(false)
      expect(isStorageError(undefined)).toBe(false)
      expect(isStorageError({})).toBe(false)
      expect(isStorageError('x')).toBe(false)
    })
  })

  describe('StorageError', () => {
    const codes: StorageErrorCode[] = ['invalid_key', 'not_found', 'backend']

    it.each(codes)('carries code, message, name, and structural flag for %s', (code) => {
      const err = new StorageError(code, 'test message')
      expect(err.code).toBe(code)
      expect(err.message).toBe('test message')
      expect(err.name).toBe('StorageError')
      expect(err.isStorageError).toBe(true)
    })
  })

  describe('assertExactStorageKey', () => {
    it.each(['', 'a/*', 'a?b', 'a/'])('throws invalid_key for %j', (key) => {
      expect(() => assertExactStorageKey(key)).toThrow(StorageError)
      try {
        assertExactStorageKey(key)
      } catch (e) {
        expect(isStorageError(e)).toBe(true)
        expect((e as StorageError).code).toBe('invalid_key')
      }
    })

    it('does not throw for a normal exact key', () => {
      expect(() => assertExactStorageKey('media/2026/06/x.png')).not.toThrow()
    })
  })

  describe('assertPresignExpiry', () => {
    it.each([0, -1, NaN, Infinity])('throws RangeError for %s', (expiresIn) => {
      expect(() => assertPresignExpiry(expiresIn)).toThrow(RangeError)
    })

    it('does not throw for a positive finite expiry', () => {
      expect(() => assertPresignExpiry(60)).not.toThrow()
    })
  })
})

describe('provider-neutral optional-generation consumers', () => {
  // Independent non-R2 backend: existing adapters need no generation support.
  function independentStorage(version?: string, cancel: () => void | Promise<void> = () => {}): ObjectStorageAdapter {
    const head = { key: 'asset', size: 3, etag: 'opaque-receipt', ...(version === undefined ? {} : { version }) }
    return {
      async put() { return head },
      async get() {
        return { ...head, body: new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array([1, 2, 3])) }, pull(c) { c.close() }, cancel }, { highWaterMark: 0 }) }
      },
      async head() { return head },
      async delete() {},
      async list() { return { objects: [head] } },
    }
  }

  async function ordinaryConsumer(storage: ObjectStorageAdapter): Promise<number | undefined> {
    return (await storage.head('asset'))?.size
  }

  async function generationConsumer(storage: ObjectStorageAdapter, expected: string): Promise<StorageObject> {
    const object = await storage.get('asset')
    if (!object?.version || object.version !== expected) {
      if (object) {
        try { await object.body.cancel() }
        catch { throw new StorageError('backend', 'Rejected response body cleanup failed') }
      }
      throw new Error('Generation binding unavailable or changed')
    }
    return object
  }

  it('lets existing independent adapters and consumers omit or ignore version metadata', async () => {
    expect(await ordinaryConsumer(independentStorage())).toBe(3)
    expect(await ordinaryConsumer(independentStorage('native-generation'))).toBe(3)
    expect((await independentStorage().put('asset', new Uint8Array([1, 2, 3]))).version).toBeUndefined()
  })

  it('lets an independent consumer explicitly require and compare the generation on the body result', async () => {
    const cancel = vi.fn()
    await expect(generationConsumer(independentStorage(undefined, cancel), 'expected')).rejects.toThrow('Generation binding unavailable or changed')
    await expect(generationConsumer(independentStorage('changed', cancel), 'expected')).rejects.toThrow('Generation binding unavailable or changed')
    expect(cancel).toHaveBeenCalledTimes(2)
    const validCancel = vi.fn()
    const object = await generationConsumer(independentStorage('expected', validCancel), 'expected')
    expect(validCancel).not.toHaveBeenCalled()
    expect(object.version).toBe('expected')
    expect(await new Response(object.body).arrayBuffer()).toEqual(new Uint8Array([1, 2, 3]).buffer)
  })

  it('keeps a consumer rejection pending until its rejected body cancellation settles', async () => {
    let started!: () => void
    let release!: () => void
    const cancelling = new Promise<void>(resolve => { started = resolve })
    const cancelled = new Promise<void>(resolve => { release = resolve })
    const cancel = vi.fn(() => { started(); return cancelled })
    let settled = false
    const pending = generationConsumer(independentStorage('changed', cancel), 'expected')
      .catch((error: unknown) => { settled = true; return error })
    await cancelling
    expect(settled).toBe(false)
    release()
    expect(await pending).toMatchObject({ message: 'Generation binding unavailable or changed' })
    expect(cancel).toHaveBeenCalledTimes(1)
  })

  it('reports consumer cleanup failure safely rather than claiming the body was released', async () => {
    const cancel = vi.fn(async () => { throw new Error('private consumer backend context') })
    await expect(generationConsumer(independentStorage(undefined, cancel), 'expected')).rejects.toMatchObject({
      isStorageError: true, code: 'backend', message: 'Rejected response body cleanup failed',
    })
    expect(cancel).toHaveBeenCalledTimes(1)
  })

})
