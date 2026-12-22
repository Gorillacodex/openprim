import { namespace, type CacheBackend } from './index.js'

/**
 * Mutual exclusion between instances, for one refresh at a time per key.
 *
 * An adapter must keep three promises: `acquire` is atomic (of any number of concurrent calls for a free key, one gets
 * `true`), a lock always expires after `ttlMs`, and `release` removes the lock only while it still holds `token`, as one
 * compare-and-delete step. A store without an atomic conditional write, such as Cloudflare KV, cannot provide this.
 */
export interface RefreshLock {
  acquire(key: string, token: string, ttlMs: number): Promise<boolean>
  release(key: string, token: string): Promise<void>
}

/** Whole numbers up to 2^31 - 1. There are no defaults: the right values depend on what the loader reads. */
export interface RefreshPolicy {
  /** How long a value is served without a refresh, counted from the end of the load that read it. At least 1. */
  freshSeconds: number
  /** How much longer the old value may be served while it is refreshed. 0 never serves an old value. */
  staleSeconds: number
  /** When a refresh lock expires if its holder never releases it. Set it above the loader's longest normal run. */
  lockTtlMs: number
  /** How long a caller with nothing to serve waits for another instance's value before it loads by itself. 0 never waits. */
  waitMs: number
}

export type SharedCacheOperation = 'read' | 'write' | 'acquire' | 'release' | 'refresh' | 'background'

/** A failure no caller sees, because the read went on without the failed part. */
export interface SharedCacheFailure {
  /**
   * What failed: the backend (`read`, `write`), the lock (`acquire`, `release`), the loader of a background refresh
   * (`refresh`), or the `background` hook itself.
   */
  operation: SharedCacheOperation
  /** The key as the caller gave it. */
  key: string
  /** The original error. It may carry connection details, so do not show it to clients. */
  error: unknown
}

export interface SharedCacheOptions {
  /** Where values are kept. All instances must use the same store. */
  backend: CacheBackend
  /** All instances must use the same lock service. */
  lock: RefreshLock
  /** Separates caches that share a backend. After a change, the values stored under the old one are no longer read. */
  namespace?: string | undefined
  /** Milliseconds since the epoch; default `Date.now`. */
  now?: (() => number) | undefined
  /**
   * Receives each background refresh as a promise that never rejects. A runtime that stops work once the response is sent
   * needs it, e.g. `(refresh) => ctx.waitUntil(refresh)` on Cloudflare Workers. Without it the refresh just keeps running,
   * which is enough in a long-lived process.
   */
  background?: ((refresh: Promise<void>) => void) | undefined
  /** Without this hook the failures it would receive are silent. Its own errors are ignored. */
  onFailure?: ((failure: SharedCacheFailure) => void) | undefined
}

export interface SharedCache {
  /**
   * The value for `key`: the stored one while it is fresh or stale, otherwise the loader's. Rejects with the loader's error
   * when there is nothing to serve, and with a `RangeError` for an invalid policy; never because the backend or lock failed.
   *
   * Concurrent callers in one process get the result of the first one's loader and policy, so use the same two for a key
   * everywhere.
   */
  getOrRefresh<T>(key: string, loader: () => Promise<T>, policy: RefreshPolicy): Promise<T>
}

interface Entry {
  refreshedAt: number
  value: unknown
}

interface Flight {
  promise: Promise<unknown>
  expiresAt: number
}

const ENVELOPE_VERSION = 1
const FIRST_PAUSE_MS = 50
/** The longest delay a timer keeps. */
const MAX_POLICY_NUMBER = 2 ** 31 - 1

/**
 * A read-through cache whose refreshes are shared by every instance on the same backend and lock. The lock only saves work:
 * when it fails, or once the wait is over, an instance loads by itself. There can be more than one load, but the cache itself
 * never fails a read.
 */
export function createSharedCache(options: SharedCacheOptions): SharedCache {
  const { backend, lock, background, onFailure } = options
  const now = options.now ?? (() => Date.now())
  const valueKey = namespace(`openprim:shared:${options.namespace ?? ''}`)
  const lockKey = namespace(`openprim:shared-lock:${options.namespace ?? ''}`)
  const reads = new Map<string, Flight>()
  const refreshes = new Map<string, Flight>()

  /** Never rejects, also when the hook throws or returns a rejecting promise. */
  async function report(operation: SharedCacheOperation, key: string, error: unknown): Promise<void> {
    try {
      await onFailure?.({ operation, key, error })
    } catch {
      // There is nowhere left to report a failing report.
    }
  }

  /**
   * The flight of `key`, or a new one. A flight stops being joined after `ttlMs`, so one that never settles blocks its own
   * process no longer than its lock blocks the others.
   */
  function join<T>(flights: Map<string, Flight>, key: string, ttlMs: number, start: () => Promise<T>): Promise<T> {
    const running = flights.get(key)
    if (running !== undefined && now() < running.expiresAt) return running.promise as Promise<T>
    const promise = start()
    const flight = { promise, expiresAt: now() + ttlMs }
    const land = () => {
      if (flights.get(key) === flight) flights.delete(key)
    }
    flights.set(key, flight)
    promise.then(land, land)
    return promise
  }

  async function read(key: string): Promise<Entry | 'missing' | 'down'> {
    try {
      return decode(await backend.get(valueKey(key)))
    } catch (error) {
      void report('read', key, error)
      return 'down'
    }
  }

  function isYounger(stored: Entry | 'missing' | 'down', seconds: number): stored is Entry {
    return typeof stored === 'object' && now() - stored.refreshedAt < seconds * 1000
  }

  function isUsable(stored: Entry | 'missing' | 'down', policy: RefreshPolicy): stored is Entry {
    return isYounger(stored, policy.freshSeconds + policy.staleSeconds)
  }

  async function write(key: string, entry: Entry, policy: RefreshPolicy): Promise<void> {
    try {
      if (entry.value === undefined) {
        await backend.del(valueKey(key))
        return
      }
      const envelope = JSON.stringify({ version: ENVELOPE_VERSION, ...entry })
      await backend.set(valueKey(key), envelope, policy.freshSeconds + policy.staleSeconds)
    } catch (error) {
      void report('write', key, error)
    }
  }

  async function release(key: string, token: string): Promise<void> {
    try {
      await lock.release(lockKey(key), token)
    } catch (error) {
      void report('release', key, error)
    }
  }

  /** Loads and stores; with a `token`, then frees the lock. The order matters: the next holder must find the value. */
  async function load<T>(key: string, loader: () => Promise<T>, policy: RefreshPolicy, token?: string): Promise<T> {
    try {
      const value = await loader()
      await write(key, { refreshedAt: now(), value }, policy)
      return value
    } finally {
      if (token !== undefined) await release(key, token)
    }
  }

  /** One try at the lock: the new value, or undefined while another instance holds it. */
  async function tryRefresh<T>(
    key: string,
    loader: () => Promise<T>,
    policy: RefreshPolicy,
    replaces?: Entry,
  ): Promise<{ value: T } | undefined> {
    const token = crypto.randomUUID()
    try {
      if (!(await lock.acquire(lockKey(key), token, policy.lockTtlMs))) return undefined
    } catch (error) {
      void report('acquire', key, error)
      return { value: await load(key, loader, policy) }
    }
    // The previous holder may have stored a value between this instance's read and its lock.
    const stored = await read(key)
    if (isUsable(stored, policy) && stored.refreshedAt !== replaces?.refreshedAt) {
      await release(key, token)
      return { value: stored.value as T }
    }
    return { value: await load(key, loader, policy, token) }
  }

  function refreshInBackground<T>(key: string, loader: () => Promise<T>, policy: RefreshPolicy, replaces: Entry): void {
    void join(refreshes, key, policy.lockTtlMs, () => {
      const refresh = tryRefresh(key, loader, policy, replaces).then(
        () => {},
        (error: unknown) => report('refresh', key, error),
      )
      try {
        background?.(refresh)
      } catch (error) {
        void report('background', key, error)
      }
      return refresh
    })
  }

  /**
   * With nothing to serve: takes the lock, or waits for its holder. Each pause doubles, so there are few reads and nobody
   * waits much longer than twice the time the load took. The lock is tried again after each one, so when a holder fails or
   * dies one waiting instance replaces it.
   */
  async function loadOrWait<T>(key: string, loader: () => Promise<T>, policy: RefreshPolicy): Promise<T> {
    const startedAt = now()
    let paused = 0
    for (let next = FIRST_PAUSE_MS; ; next *= 2) {
      const refreshed = await tryRefresh(key, loader, policy)
      if (refreshed !== undefined) return refreshed.value
      // The clock counts slow reads; the sum of the pauses ends the wait also when the clock does not move.
      const left = policy.waitMs - Math.max(paused, now() - startedAt)
      if (left <= 0) return load(key, loader, policy)
      const pause = Math.min(next, left)
      await new Promise((resolve) => setTimeout(resolve, pause))
      paused += pause
      const stored = await read(key)
      if (stored === 'down') return load(key, loader, policy)
      if (isUsable(stored, policy)) return stored.value as T
    }
  }

  return {
    async getOrRefresh<T>(key: string, loader: () => Promise<T>, policy: RefreshPolicy): Promise<T> {
      assertPolicy(policy)
      return join(reads, key, policy.lockTtlMs + policy.waitMs, async () => {
        const stored = await read(key)
        if (stored === 'down') return load(key, loader, policy)
        if (!isUsable(stored, policy)) return loadOrWait(key, loader, policy)
        if (!isYounger(stored, policy.freshSeconds)) refreshInBackground(key, loader, policy, stored)
        return stored.value as T
      })
    },
  }
}

/** Anything but a complete envelope of this version is a miss. */
function decode(raw: string | undefined): Entry | 'missing' {
  if (raw === undefined) return 'missing'
  try {
    const envelope = JSON.parse(raw) as Partial<Entry & { version: unknown }> | null
    if (envelope?.version !== ENVELOPE_VERSION || envelope.value === undefined) return 'missing'
    if (typeof envelope.refreshedAt !== 'number') return 'missing'
    return { refreshedAt: envelope.refreshedAt, value: envelope.value }
  } catch {
    return 'missing'
  }
}

function assertPolicy(policy: RefreshPolicy): void {
  assertWhole('freshSeconds', policy.freshSeconds, 1)
  assertWhole('staleSeconds', policy.staleSeconds, 0)
  assertWhole('lockTtlMs', policy.lockTtlMs, 1)
  assertWhole('waitMs', policy.waitMs, 0)
}

function assertWhole(name: keyof RefreshPolicy, value: number, min: number): void {
  if (Number.isInteger(value) && value >= min && value <= MAX_POLICY_NUMBER) return
  throw new RangeError(`${name} must be a whole number from ${min} to ${MAX_POLICY_NUMBER}`)
}
