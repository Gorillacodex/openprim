import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCache, type CacheBackend } from './index.js'
import { createMemoryBackend, createMemoryRefreshLock } from './memory.js'
import {
  createSharedCache,
  type RefreshLock,
  type RefreshPolicy,
  type SharedCacheFailure,
  type SharedCacheOptions,
} from './shared.js'

const POLICY: RefreshPolicy = { freshSeconds: 60, staleSeconds: 600, lockTtlMs: 10_000, waitMs: 5_000 }
const NO_STALE: RefreshPolicy = { ...POLICY, staleSeconds: 0 }
const never = () => new Promise<never>(() => {})
const after = <T>(ms: number, value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms))
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms)

/** One backend and one lock, as many server instances share them. */
function createCluster(shared: Partial<SharedCacheOptions> = {}) {
  const backend = shared.backend ?? createMemoryBackend()
  const lock = shared.lock ?? createMemoryRefreshLock()
  const failures: SharedCacheFailure[] = []
  const onFailure = (failure: SharedCacheFailure) => { failures.push(failure) }
  const instance = (own: Partial<SharedCacheOptions> = {}) =>
    createSharedCache({ onFailure, ...shared, ...own, backend: own.backend ?? backend, lock: own.lock ?? lock })
  return { backend, lock, failures, operations: () => failures.map((failure) => failure.operation), instance }
}

/** A promise settled from outside. */
function createGate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => { open = resolve })
  return { opened, open }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
})

afterEach(() => {
  vi.useRealTimers()
})

describe('one load for many instances', () => {
  it('a cold key: every instance gets the value of a single load', async () => {
    const { instance, failures } = createCluster()
    const loader = vi.fn(() => after(1_000, { id: 7 }))
    const reads = Promise.all(Array.from({ length: 8 }, () => instance().getOrRefresh('k', loader, POLICY)))
    await tick(5_000)
    await expect(reads).resolves.toEqual(Array.from({ length: 8 }, () => ({ id: 7 })))
    expect(loader).toHaveBeenCalledTimes(1)
    expect(failures).toEqual([])
  })

  it('an expired key: exactly one more load', async () => {
    const { instance } = createCluster()
    const instances = Array.from({ length: 8 }, () => instance())
    let version = 0
    const loader = vi.fn(() => after(1_000, ++version))
    const first = instances[0]!.getOrRefresh('k', loader, NO_STALE)
    await tick(1_000)
    await expect(first).resolves.toBe(1)

    await tick(60_000)
    const reads = Promise.all(instances.map((cache) => cache.getOrRefresh('k', loader, NO_STALE)))
    await tick(5_000)
    await expect(reads).resolves.toEqual(instances.map(() => 2))
    expect(loader).toHaveBeenCalledTimes(2)
  })

  it('an instance that gets the lock after the value was stored uses it instead of loading again', async () => {
    const { instance, lock } = createCluster()
    const acquire = vi.spyOn(lock, 'acquire')
    const gate = createGate()
    const late = instance({
      lock: { ...lock, acquire: async (...args) => { await gate.opened; return lock.acquire(...args) } },
    })
    const loader = vi.fn(async () => 'value')
    const lateRead = late.getOrRefresh('k', loader, POLICY)
    await tick()
    await expect(instance().getOrRefresh('k', loader, POLICY)).resolves.toBe('value')
    gate.open()
    await expect(lateRead).resolves.toBe('value')
    expect(loader).toHaveBeenCalledTimes(1)
    // It gave the lock back as well.
    await expect(lock.acquire(acquire.mock.calls[0]![0], 'probe', 1)).resolves.toBe(true)
  })

  it('callers in one process share one read and one load, whatever the lock says', async () => {
    const backend = createMemoryBackend()
    const get = vi.spyOn(backend, 'get')
    const acquire = vi.fn(async () => true)
    const cache = createSharedCache({ backend, lock: { acquire, release: async () => {} } })
    const loader = vi.fn(() => after(100, 'value'))
    const reads = Promise.all(Array.from({ length: 5 }, () => cache.getOrRefresh('k', loader, POLICY)))
    await tick(100)
    await expect(reads).resolves.toEqual(Array.from({ length: 5 }, () => 'value'))
    expect(loader).toHaveBeenCalledTimes(1)
    expect(acquire).toHaveBeenCalledTimes(1)
    expect(get).toHaveBeenCalledTimes(2) // the first read, and the one after the lock was taken
  })

  it('keys and namespaces do not share values', async () => {
    const { instance } = createCluster()
    const a = instance({ namespace: 'a' })
    await a.getOrRefresh('k', async () => 'a/k', POLICY)
    await expect(a.getOrRefresh('other', async () => 'a/other', POLICY)).resolves.toBe('a/other')
    await expect(instance({ namespace: 'b' }).getOrRefresh('k', async () => 'b/k', POLICY)).resolves.toBe('b/k')
    await expect(instance().getOrRefresh('a:k', async () => 'none', POLICY)).resolves.toBe('none')
    await expect(instance({ namespace: 'a' }).getOrRefresh('k', async () => 'again', POLICY)).resolves.toBe('a/k')
  })

  it('a load in one namespace does not hold up the same key in another', async () => {
    const { instance } = createCluster()
    void instance({ namespace: 'a' }).getOrRefresh('k', never, POLICY)
    await tick()
    // No time passes, so this read did not wait.
    await expect(instance({ namespace: 'b' }).getOrRefresh('k', async () => 'b/k', POLICY)).resolves.toBe('b/k')
  })
})

describe('fresh and stale', () => {
  it('serves a fresh value without the lock or the loader', async () => {
    const { instance, lock } = createCluster()
    await instance().getOrRefresh('k', async () => 'old', POLICY)
    const acquire = vi.spyOn(lock, 'acquire')
    const loader = vi.fn(async () => 'new')
    await tick(59_999)
    await expect(instance().getOrRefresh('k', loader, POLICY)).resolves.toBe('old')
    await tick()
    expect(loader).not.toHaveBeenCalled()
    expect(acquire).not.toHaveBeenCalled()
  })

  it('serves the old value at once to every instance while one of them refreshes', async () => {
    const { instance } = createCluster()
    const instances = Array.from({ length: 6 }, () => instance())
    await instances[0]!.getOrRefresh('k', async () => 'old', POLICY)
    await tick(60_000)

    const loader = vi.fn(() => after(3_000, 'new'))
    // No time passes, so nobody waited for the loader.
    await expect(Promise.all(instances.map((cache) => cache.getOrRefresh('k', loader, POLICY))))
      .resolves.toEqual(instances.map(() => 'old'))
    await tick(3_000)
    expect(loader).toHaveBeenCalledTimes(1)
    await expect(Promise.all(instances.map((cache) => cache.getOrRefresh('k', loader, POLICY))))
      .resolves.toEqual(instances.map(() => 'new'))
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('does not wait for the lock service to serve the old value', async () => {
    const { instance } = createCluster()
    await instance().getOrRefresh('k', async () => 'old', POLICY)
    await tick(60_000)
    const hung = instance({ lock: { acquire: never, release: async () => {} } })
    await expect(hung.getOrRefresh('k', async () => 'new', POLICY)).resolves.toBe('old')
  })

  it('a background refresh that gets the lock late keeps the value another instance just stored', async () => {
    const { instance, lock } = createCluster()
    await instance().getOrRefresh('k', async () => 'old', POLICY)
    await tick(60_000)
    const gate = createGate()
    const late = instance({
      lock: { ...lock, acquire: async (...args) => { await gate.opened; return lock.acquire(...args) } },
    })
    const loader = vi.fn(async () => 'new')
    await expect(late.getOrRefresh('k', loader, POLICY)).resolves.toBe('old')
    await instance().getOrRefresh('k', loader, POLICY)
    await tick()
    expect(loader).toHaveBeenCalledTimes(1)
    gate.open()
    await tick()
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('one process starts one background refresh, however many callers see the old value', async () => {
    const { instance, lock } = createCluster()
    const cache = instance()
    await cache.getOrRefresh('k', async () => 'old', POLICY)
    await tick(60_000)
    const acquire = vi.spyOn(lock, 'acquire')
    const loader = vi.fn(() => after(3_000, 'new'))
    for (let read = 0; read < 5; read++) {
      await expect(cache.getOrRefresh('k', loader, POLICY)).resolves.toBe('old')
    }
    await tick(3_000)
    expect(loader).toHaveBeenCalledTimes(1)
    expect(acquire).toHaveBeenCalledTimes(1)
  })

  it('a value past fresh plus stale is loaded again, not served', async () => {
    // This backend ignores the TTL, so only the age in the entry can rule the value out.
    const values = new Map<string, string>()
    const backend: CacheBackend = {
      get: async (key) => values.get(key),
      set: async (key, value) => { values.set(key, value) },
      del: async (key) => { values.delete(key) },
    }
    const { instance } = createCluster({ backend })
    await instance().getOrRefresh('k', async () => 'old', POLICY)
    await tick(660_000 - 1)
    await expect(instance().getOrRefresh('k', never, POLICY)).resolves.toBe('old')
    await tick(10_000 + 1)
    await expect(instance().getOrRefresh('k', async () => 'new', POLICY)).resolves.toBe('new')
  })

  it('counts the age from the end of the load, so a load longer than the fresh time is still shared', async () => {
    const { instance } = createCluster()
    const slowLoader = { ...NO_STALE, lockTtlMs: 120_000 }
    const first = instance().getOrRefresh('k', () => after(90_000, 'value'), slowLoader)
    await tick(90_000)
    await first
    const loader = vi.fn(async () => 'new')
    await tick(59_999)
    await expect(instance().getOrRefresh('k', loader, slowLoader)).resolves.toBe('value')
    expect(loader).not.toHaveBeenCalled()
    await tick(1)
    await expect(instance().getOrRefresh('k', loader, slowLoader)).resolves.toBe('new')
  })

  it('serves an entry written by an instance whose clock is ahead', async () => {
    const { instance } = createCluster()
    await instance({ now: () => Date.now() + 30_000 }).getOrRefresh('k', async () => 'ahead', POLICY)
    const loader = vi.fn(async () => 'new')
    await expect(instance().getOrRefresh('k', loader, POLICY)).resolves.toBe('ahead')
    expect(loader).not.toHaveBeenCalled()
  })

  it('gives the backend a whole-second TTL of fresh plus stale', async () => {
    const { backend, instance } = createCluster()
    const set = vi.spyOn(backend, 'set')
    await instance().getOrRefresh('k', async () => 'value', { ...POLICY, freshSeconds: 45, staleSeconds: 15 })
    expect(set).toHaveBeenCalledTimes(1)
    expect(set.mock.calls[0]![2]).toBe(60)
  })
})

describe('the background hook', () => {
  it('receives a promise that covers the whole refresh', async () => {
    const { instance, lock } = createCluster()
    await instance().getOrRefresh('k', async () => 'old', POLICY)
    await tick(60_000)
    const release = vi.spyOn(lock, 'release')
    const background = vi.fn<(refresh: Promise<void>) => void>()
    const cache = instance({ background })
    await expect(cache.getOrRefresh('k', () => after(2_000, 'new'), POLICY)).resolves.toBe('old')
    expect(background).toHaveBeenCalledTimes(1)
    let settled = false
    const refresh = background.mock.calls[0]![0].then(() => { settled = true })
    await tick(1_999)
    expect(settled).toBe(false)
    await tick(1)
    await refresh
    expect(release).toHaveBeenCalledTimes(1)
    await expect(cache.getOrRefresh('k', never, POLICY)).resolves.toBe('new')
  })

  it('a hook that throws is reported; the caller still gets the old value and the refresh still runs', async () => {
    const { instance, failures } = createCluster()
    await instance().getOrRefresh('k', async () => 'old', POLICY)
    await tick(60_000)
    const error = new TypeError('Illegal invocation')
    const cache = instance({ background: () => { throw error } })
    await expect(cache.getOrRefresh('k', async () => 'new', POLICY)).resolves.toBe('old')
    await tick()
    expect(failures).toEqual([{ operation: 'background', key: 'k', error }])
    await expect(cache.getOrRefresh('k', never, POLICY)).resolves.toBe('new')
  })
})

describe('waiting for another instance', () => {
  /** An instance that took the lock and will never finish. */
  async function withDeadHolder(shared: Partial<SharedCacheOptions> = {}) {
    const cluster = createCluster(shared)
    void cluster.instance().getOrRefresh('k', never, POLICY)
    await tick()
    return cluster
  }

  it('waits a bounded time with a few reads, then loads', async () => {
    const { backend, instance, failures } = await withDeadHolder()
    const get = vi.spyOn(backend, 'get')
    const loader = vi.fn(async () => 'mine')
    const read = instance().getOrRefresh('k', loader, POLICY)
    await tick(4_999)
    expect(loader).not.toHaveBeenCalled()
    await tick(1)
    await expect(read).resolves.toBe('mine')
    expect(loader).toHaveBeenCalledTimes(1)
    expect(get.mock.calls.length).toBeGreaterThan(2)
    expect(get.mock.calls.length).toBeLessThanOrEqual(8)
    expect(failures).toEqual([])
    // The value loaded without the lock is shared too.
    await expect(instance().getOrRefresh('k', never, POLICY)).resolves.toBe('mine')
  })

  it('counts slow reads into the bound', async () => {
    const { backend, instance } = await withDeadHolder()
    const slow = instance({ backend: { ...backend, get: async (key) => after(1_000, await backend.get(key)) } })
    const loader = vi.fn(async () => 'mine')
    const read = slow.getOrRefresh('k', loader, POLICY)
    await tick(1_000 + 5_000 + 1_000)
    await expect(read).resolves.toBe('mine')
  })

  it('ends even when the clock stands still', async () => {
    const { instance } = await withDeadHolder()
    const read = instance({ now: () => 0 }).getOrRefresh('k', async () => 'mine', POLICY)
    await tick(5_000)
    await expect(read).resolves.toBe('mine')
  })

  it('waitMs 0 loads at once', async () => {
    const { instance } = await withDeadHolder()
    await expect(instance().getOrRefresh('k', async () => 'mine', { ...POLICY, waitMs: 0 })).resolves.toBe('mine')
  })

  it('a dead holder is replaced by one instance once its lock expires', async () => {
    const { instance } = await withDeadHolder()
    const patient = { ...POLICY, waitMs: 60_000 }
    const loader = vi.fn(() => after(1_000, 'replacement'))
    const reads = Promise.all(Array.from({ length: 4 }, () => instance().getOrRefresh('k', loader, patient)))
    await tick(9_999)
    expect(loader).not.toHaveBeenCalled()
    await tick(50_000)
    await expect(reads).resolves.toEqual(Array.from({ length: 4 }, () => 'replacement'))
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('a slow holder that finishes late does not free the lock of the next holder', async () => {
    const { instance } = createCluster()
    const slow = instance().getOrRefresh('k', () => after(12_000, undefined), POLICY)
    await tick(10_000)
    const next = instance().getOrRefresh('k', () => after(9_000, 'next'), POLICY)
    await tick(2_000)
    await slow // released with its own token, while the next holder is still loading

    const third = vi.fn(async () => 'third')
    const read = instance().getOrRefresh('k', third, { ...POLICY, waitMs: 30_000 })
    await tick(6_999)
    expect(third).not.toHaveBeenCalled()
    await tick(23_001)
    await expect(next).resolves.toBe('next')
    await expect(read).resolves.toBe('next')
    expect(third).not.toHaveBeenCalled()
  })

  it('a load that hangs does not hold its own process for longer than the lock and the wait', async () => {
    const { instance } = createCluster()
    const cache = instance()
    void cache.getOrRefresh('k', never, POLICY)
    await tick(14_999)
    const joined = vi.fn(async () => 'joined')
    void cache.getOrRefresh('k', joined, POLICY)
    await tick()
    expect(joined).not.toHaveBeenCalled()
    await tick(1)
    await expect(cache.getOrRefresh('k', async () => 'again', POLICY)).resolves.toBe('again')
  })

  it('a replaced load that ends late does not stop callers from joining its replacement', async () => {
    const { instance } = createCluster({ lock: { acquire: async () => true, release: async () => {} } })
    const cache = instance()
    void cache.getOrRefresh('k', () => after(16_000, undefined), POLICY)
    await tick(15_000)
    const replacement = cache.getOrRefresh('k', () => after(3_000, 'replacement'), POLICY)
    await tick(2_000) // the first load has ended
    const loader = vi.fn(async () => 'third')
    const joined = cache.getOrRefresh('k', loader, POLICY)
    await tick(1_000)
    await expect(Promise.all([replacement, joined])).resolves.toEqual(['replacement', 'replacement'])
    expect(loader).not.toHaveBeenCalled()
  })

  it('a background refresh that hangs is replaced in its own process once the lock expires', async () => {
    const { instance } = createCluster()
    const cache = instance()
    await cache.getOrRefresh('k', async () => 'old', POLICY)
    await tick(60_000)
    await expect(cache.getOrRefresh('k', never, POLICY)).resolves.toBe('old')
    await tick(9_999)
    const loader = vi.fn(async () => 'new')
    await cache.getOrRefresh('k', loader, POLICY)
    await tick()
    expect(loader).not.toHaveBeenCalled()
    await tick(1)
    await expect(cache.getOrRefresh('k', loader, POLICY)).resolves.toBe('old')
    await tick()
    expect(loader).toHaveBeenCalledTimes(1)
  })
})

describe('a loader that fails', () => {
  it('rejects every joined caller and frees the lock', async () => {
    const { instance, failures } = createCluster()
    const cache = instance()
    const error = new Error('upstream')
    const loader = vi.fn(async () => { throw error })
    const results = await Promise.allSettled([cache.getOrRefresh('k', loader, POLICY), cache.getOrRefresh('k', loader, POLICY)])
    expect(results).toEqual([{ status: 'rejected', reason: error }, { status: 'rejected', reason: error }])
    expect(loader).toHaveBeenCalledTimes(1)
    expect(failures).toEqual([]) // the callers have the error already

    // No time passed: the lock was released, not left to expire. The same process may try again too.
    await expect(cache.getOrRefresh('k', async () => 'recovered', { ...POLICY, waitMs: 60_000 })).resolves.toBe('recovered')
  })

  it('a loader that throws synchronously frees the lock too', async () => {
    const { instance, lock } = createCluster()
    const release = vi.spyOn(lock, 'release')
    await expect(instance().getOrRefresh('k', () => { throw new Error('sync') }, POLICY)).rejects.toThrow('sync')
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('one waiting instance takes over; the others get its value', async () => {
    const { instance } = createCluster()
    const failing = instance().getOrRefresh('k', async () => { await after(1_000, null); throw new Error('upstream') }, POLICY)
    const rejected = expect(failing).rejects.toThrow('upstream')
    await tick()
    const loader = vi.fn(() => after(200, 'second try'))
    const reads = Promise.all([1, 2, 3].map(() => instance().getOrRefresh('k', loader, POLICY)))
    await tick(5_000)
    await rejected
    await expect(reads).resolves.toEqual(['second try', 'second try', 'second try'])
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('in the background: keeps the old value, reports the error, and the next read tries again', async () => {
    const { instance, failures } = createCluster()
    const cache = instance()
    await cache.getOrRefresh('k', async () => 'old', POLICY)
    await tick(60_000)
    const error = new Error('upstream')
    await expect(cache.getOrRefresh('k', async () => { throw error }, POLICY)).resolves.toBe('old')
    await tick()
    expect(failures).toEqual([{ operation: 'refresh', key: 'k', error }])
    await expect(cache.getOrRefresh('k', async () => 'new', POLICY)).resolves.toBe('old')
    await tick()
    await expect(cache.getOrRefresh('k', never, POLICY)).resolves.toBe('new')
  })

  it.each([
    ['throws', () => { throw new Error('hook') }],
    ['rejects', async () => { throw new Error('hook') }],
    ['is missing', undefined],
  ])('a report hook that %s causes no unhandled rejection', async (_label, onFailure) => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const { instance } = createCluster()
      await instance().getOrRefresh('k', async () => 'old', POLICY)
      await tick(60_000)
      const background = vi.fn<(refresh: Promise<void>) => void>()
      const cache = instance({ onFailure, background })
      await expect(cache.getOrRefresh('k', async () => { throw new Error('upstream') }, POLICY)).resolves.toBe('old')
      await expect(background.mock.calls[0]![0]).resolves.toBeUndefined()
      vi.useRealTimers()
      await new Promise((resolve) => setImmediate(resolve)) // unhandled rejections surface after the microtasks
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })
})

describe('outages', () => {
  const error = new Error('connection refused')
  const down = async () => { throw error }

  it('lock down: loads without it and reports', async () => {
    const release = vi.fn(async () => {})
    const { instance, failures } = createCluster({ lock: { acquire: down, release } })
    await expect(instance().getOrRefresh('k', async () => 'value', POLICY)).resolves.toBe('value')
    expect(failures).toEqual([{ operation: 'acquire', key: 'k', error }])
    expect(release).not.toHaveBeenCalled()
    await expect(instance().getOrRefresh('k', never, POLICY)).resolves.toBe('value')
  })

  it('lock down while the value is stale: serves it and refreshes without the lock', async () => {
    const { instance, operations } = createCluster()
    await instance().getOrRefresh('k', async () => 'old', POLICY)
    await tick(60_000)
    const cache = instance({ lock: { acquire: down, release: down } })
    await expect(cache.getOrRefresh('k', async () => 'new', POLICY)).resolves.toBe('old')
    await tick()
    expect(operations()).toEqual(['acquire'])
    await expect(cache.getOrRefresh('k', never, POLICY)).resolves.toBe('new')
  })

  it('a failed release is reported and does not fail the read', async () => {
    const { instance, failures } = createCluster({ lock: { acquire: async () => true, release: down } })
    await expect(instance().getOrRefresh('k', async () => 'value', POLICY)).resolves.toBe('value')
    expect(failures).toEqual([{ operation: 'release', key: 'k', error }])
  })

  it('backend down: loads at once, without taking the lock or waiting', async () => {
    const acquire = vi.fn(async () => false)
    const { instance, operations } = createCluster({ backend: { get: down, set: down, del: down }, lock: { acquire, release: down } })
    await expect(instance().getOrRefresh('k', async () => 'value', POLICY)).resolves.toBe('value')
    expect(operations()).toEqual(['read', 'write'])
    expect(acquire).not.toHaveBeenCalled()
  })

  it('backend lost while waiting: stops waiting and loads', async () => {
    const backend = createMemoryBackend()
    const { instance, operations } = createCluster({ backend, lock: { acquire: async () => false, release: async () => {} } })
    const loader = vi.fn(async () => 'value')
    const read = instance().getOrRefresh('k', loader, POLICY)
    await tick()
    vi.spyOn(backend, 'get').mockRejectedValue(error)
    await tick(4_999)
    await expect(read).resolves.toBe('value')
    expect(loader).toHaveBeenCalledTimes(1)
    expect(operations()).toEqual(['read'])
  })

  it('a value that cannot be stored is still returned, and the lock is freed', async () => {
    const backend = createMemoryBackend()
    const { instance, lock, operations } = createCluster({ backend })
    const release = vi.spyOn(lock, 'release')
    vi.spyOn(backend, 'set').mockRejectedValueOnce(error)
    await expect(instance().getOrRefresh('k', async () => 'value', POLICY)).resolves.toBe('value')
    await expect(instance().getOrRefresh('k', async () => 10n, POLICY)).resolves.toBe(10n) // JSON has no bigint
    vi.spyOn(backend, 'del').mockRejectedValueOnce(error)
    await expect(instance().getOrRefresh('k', async () => undefined, POLICY)).resolves.toBeUndefined()
    expect(operations()).toEqual(['write', 'write', 'write'])
    expect(release).toHaveBeenCalledTimes(3)
  })
})

describe('stored entries', () => {
  /** The one backend key a load writes. */
  async function storedKey() {
    const backend = createMemoryBackend()
    const set = vi.spyOn(backend, 'set')
    await createCluster({ backend }).instance({ namespace: 'ns' }).getOrRefresh('k', async () => 'x', POLICY)
    return set.mock.calls[0]![0]
  }

  it.each([
    ['not JSON', '{"version":1,'],
    ['a plain value', '"plain"'],
    ['null', 'null'],
    ['a list', '[]'],
    ['an unknown version', JSON.stringify({ version: 2, refreshedAt: Date.parse('2026-01-01'), value: 'bad' })],
    ['no version', JSON.stringify({ refreshedAt: Date.parse('2026-01-01'), value: 'bad' })],
    ['a refresh time that is not a number', JSON.stringify({ version: 1, refreshedAt: String(Date.parse('2026-01-01')), value: 'bad' })],
    ['no refresh time', JSON.stringify({ version: 1, value: 'bad' })],
    ['no value', JSON.stringify({ version: 1, refreshedAt: Date.parse('2026-01-01') })],
  ])('%s is a miss and is replaced', async (_label, raw) => {
    const { backend, instance, failures } = createCluster()
    await backend.set(await storedKey(), raw)
    const cache = instance({ namespace: 'ns' })
    await expect(cache.getOrRefresh('k', async () => 'good', POLICY)).resolves.toBe('good')
    await expect(cache.getOrRefresh('k', never, POLICY)).resolves.toBe('good')
    expect(failures).toEqual([])
  })

  it('never meets a value of createCache on the same backend and key', async () => {
    const { backend, instance } = createCluster()
    const plain = createCache(backend)
    await plain.set('k', 'plain')
    await expect(instance().getOrRefresh('k', async () => 'shared', POLICY)).resolves.toBe('shared')
    await expect(plain.get('k')).resolves.toBe('plain')
  })

  it('the lock and the value use different keys, so one store can hold both', async () => {
    const { backend, lock, instance } = createCluster()
    const set = vi.spyOn(backend, 'set')
    const acquire = vi.spyOn(lock, 'acquire')
    await instance().getOrRefresh('k', async () => 'value', POLICY)
    expect(acquire.mock.calls[0]![0]).not.toBe(set.mock.calls[0]![0])
  })

  it.each([null, false, 0, ''])('%j is a value and is stored', async (value) => {
    const { instance } = createCluster()
    const loader = vi.fn(async () => value)
    await expect(instance().getOrRefresh('k', loader, POLICY)).resolves.toBe(value)
    await expect(instance().getOrRefresh('k', loader, POLICY)).resolves.toBe(value)
    expect(loader).toHaveBeenCalledTimes(1)
  })

  it('undefined is returned but not stored, and removes the old value', async () => {
    const { backend, instance } = createCluster()
    const cache = instance()
    const set = vi.spyOn(backend, 'set')
    await expect(cache.getOrRefresh('k', async () => undefined, POLICY)).resolves.toBeUndefined()
    expect(set).not.toHaveBeenCalled()

    await cache.getOrRefresh<string | undefined>('k', async () => 'old', POLICY)
    await tick(60_000)
    await expect(cache.getOrRefresh('k', async () => undefined, POLICY)).resolves.toBe('old')
    await tick()
    await expect(cache.getOrRefresh('k', async () => 'back', POLICY)).resolves.toBe('back')
  })
})

describe('invalid policies', () => {
  it.each<Partial<Record<keyof RefreshPolicy, unknown>>>([
    { freshSeconds: 0 },
    { freshSeconds: 1.5 },
    { freshSeconds: Number.NaN },
    { freshSeconds: '60' },
    { freshSeconds: undefined },
    { staleSeconds: -1 },
    { staleSeconds: Infinity },
    { lockTtlMs: 0 },
    { lockTtlMs: 0.5 },
    { waitMs: -1 },
    { waitMs: 2 ** 31 },
  ])('%o is refused before anything is read or loaded', async (invalid) => {
    const { backend, instance } = createCluster()
    const get = vi.spyOn(backend, 'get')
    const loader = vi.fn(async () => 'value')
    const policy = { ...POLICY, ...invalid } as RefreshPolicy
    await expect(instance().getOrRefresh('k', loader, policy)).rejects.toThrow(RangeError)
    expect(get).not.toHaveBeenCalled()
    expect(loader).not.toHaveBeenCalled()
  })
})

it('a host can bring its own lock: the port is two calls', async () => {
  const calls: string[] = []
  let held: string | undefined
  const lock: RefreshLock = {
    async acquire(_key, token, ttlMs) { calls.push(`acquire ${ttlMs}`); held = token; return true },
    async release(_key, token) { calls.push(token === held ? 'release own' : 'release other') },
  }
  const cache = createSharedCache({ backend: createMemoryBackend(), lock })
  await cache.getOrRefresh('k', async () => 'value', POLICY)
  expect(calls).toEqual(['acquire 10000', 'release own'])
})
