import { it, expect, vi, beforeEach, afterEach, describe } from 'vitest'
import { createMemoryBackend, createMemoryRefreshLock } from './memory.js'

describe('createMemoryBackend', () => {
  it('miss → undefined', async () => {
    const backend = createMemoryBackend()
    await expect(backend.get('missing')).resolves.toBeUndefined()
  })

  it('set + get round-trip', async () => {
    const backend = createMemoryBackend()
    await backend.set('k', 'v')
    await expect(backend.get('k')).resolves.toBe('v')
  })

  it('del removes a key', async () => {
    const backend = createMemoryBackend()
    await backend.set('k', 'v')
    await backend.del('k')
    await expect(backend.get('k')).resolves.toBeUndefined()
  })

  describe('ttl expiry', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-06-16T12:00:00.000Z'))
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('lazy-expires on read after ttl', async () => {
      const backend = createMemoryBackend()
      await backend.set('k', 'v', 1)
      vi.advanceTimersByTime(1001)
      await expect(backend.get('k')).resolves.toBeUndefined()
    })
  })
})

describe('createMemoryRefreshLock', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('one holder at a time, per key', async () => {
    const lock = createMemoryRefreshLock()
    await expect(lock.acquire('k', 'a', 1_000)).resolves.toBe(true)
    await expect(lock.acquire('k', 'b', 1_000)).resolves.toBe(false)
    await expect(lock.acquire('other', 'b', 1_000)).resolves.toBe(true)
    await lock.release('k', 'a')
    await expect(lock.acquire('k', 'b', 1_000)).resolves.toBe(true)
  })

  it('a lock expires after its ttl', async () => {
    const lock = createMemoryRefreshLock()
    await lock.acquire('k', 'a', 1_000)
    vi.advanceTimersByTime(999)
    await expect(lock.acquire('k', 'b', 1_000)).resolves.toBe(false)
    vi.advanceTimersByTime(1)
    await expect(lock.acquire('k', 'b', 1_000)).resolves.toBe(true)
  })

  it('a late release does not free the lock of the next holder', async () => {
    const lock = createMemoryRefreshLock()
    await lock.acquire('k', 'a', 1_000)
    vi.advanceTimersByTime(1_000)
    await lock.acquire('k', 'b', 1_000)
    await lock.release('k', 'a')
    await expect(lock.acquire('k', 'c', 1_000)).resolves.toBe(false)
  })
})
