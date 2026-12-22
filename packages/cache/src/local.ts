/**
 * A bounded cache with expiry for values that one process asks for again and again, such as settings, a feature flag or a key
 * set. It holds values, never running loads: some runtimes do not let one request wait for work that another one started.
 */

/** Both numbers are required: the right ones depend on what is loaded and on how old an answer may be. */
export interface LocalCacheOptions<Value> {
  /** The most values held at once: a positive safe integer. */
  maxEntries: number
  /** The longest a value is served, in milliseconds from the start of the load that read it: a positive safe integer. */
  ttlMs: number
  /** Names an answer that reports a failure. Such an answer is returned to its caller and never stored. */
  isFailure?: ((value: Value) => boolean) | undefined
  /** Milliseconds from any fixed point; default `Date.now`. */
  now?: (() => number) | undefined
}

export interface LocalCacheEntryOptions {
  /** A shorter limit than the cache's own `ttlMs`: a positive safe integer, at most that number. */
  ttlMs?: number | undefined
}

/** Values are held and returned by reference, so callers must not change them. */
export interface LocalCache<Value> {
  /**
   * The stored value while it is fresh, otherwise the answer of `load`, which is stored unless it is a failure or
   * `undefined`. With `ttlMs`, a value that is older is not served to this caller, and the answer is kept no longer.
   *
   * Rejects with the error of `load`, and with a `RangeError` for an invalid `ttlMs` before anything is served or loaded.
   * Concurrent reads of one key each call their own `load`.
   */
  read(key: string, load: () => Promise<Value>, options?: LocalCacheEntryOptions): Promise<Value>
  /** The stored value while it is fresh, or `undefined`. It counts as a use. */
  peek(key: string): Value | undefined
  /**
   * Stores a value the caller has now, such as one it just wrote; its age counts from this call. Loads of the key that are
   * already running no longer store their answer. `undefined` deletes the key, and a value `isFailure` names changes nothing.
   * Throws a `RangeError` for an invalid `ttlMs`.
   */
  set(key: string, value: Value, options?: LocalCacheEntryOptions): void
  /** Removes the value. Loads of the key that are already running no longer store their answer. */
  delete(key: string): void
  /** Removes every value. Loads that are already running no longer store their answer. */
  clear(): void
  /** How many fresh values are held. */
  size(): number
}

interface Entry<Value> {
  readonly value: Value
  /** The number of the load that read it. Numbers, not times, order loads: two can start in the same millisecond. */
  readonly order: number
  readonly startedAt: number
  readonly ttlMs: number
}

/**
 * Create it once per process, not per request. Everyone the process serves shares it, so a value that belongs to one user
 * needs that user in its key. Throws a `RangeError` when `maxEntries` or `ttlMs` is not a positive safe integer.
 */
export function createLocalCache<Value>(options: LocalCacheOptions<Value>): LocalCache<Value> {
  const { maxEntries, ttlMs, isFailure } = options
  const now = options.now ?? (() => Date.now())
  assertPositive('maxEntries', maxEntries)
  assertPositive('ttlMs', ttlMs)

  /** The least recently used first. */
  const entries = new Map<string, Entry<Value>>()
  /** For each invalidated key, the last load that had started by then; the oldest invalidation first. */
  const barriers = new Map<string, number>()
  /** No load up to this number may store, whatever its key. */
  let floor = 0
  let lastOrder = 0
  let latest = Number.NEGATIVE_INFINITY

  /** After a step back no age is known any more, neither of the values nor of the running loads. */
  function readClock(): number {
    const at = now()
    if (at < latest) clear()
    latest = at
    return at
  }

  function clear(): void {
    entries.clear()
    barriers.clear()
    floor = lastOrder
  }

  /**
   * There is no list of running loads, because a load that never ends would stay on it for ever. Each invalidation leaves a
   * record instead. Past `maxEntries` records the oldest becomes the floor, which can refuse the answer of an unrelated load
   * and never lets an outdated one in.
   */
  function invalidate(key: string): void {
    entries.delete(key)
    barriers.delete(key)
    barriers.set(key, lastOrder)
    for (const [oldest, order] of barriers) {
      if (barriers.size <= maxEntries) return
      barriers.delete(oldest)
      floor = order
    }
  }

  function mayStore(key: string, order: number): boolean {
    return order > floor && order > (barriers.get(key) ?? 0) && order > (entries.get(key)?.order ?? 0)
  }

  function store(key: string, entry: Entry<Value>, at: number): void {
    entries.delete(key)
    if (entry.value === undefined || !isYounger(entry, entry.ttlMs, at)) return
    if (entries.size >= maxEntries) dropExpired(at)
    for (const leastRecent of entries.keys()) {
      if (entries.size < maxEntries) break
      entries.delete(leastRecent)
    }
    entries.set(key, entry)
  }

  function dropExpired(at: number): void {
    for (const [key, entry] of entries) {
      if (!isYounger(entry, entry.ttlMs, at)) entries.delete(key)
    }
  }

  function use(key: string, maxAgeMs: number, at: number): Value | undefined {
    const entry = entries.get(key)
    if (entry === undefined || !isYounger(entry, Math.min(entry.ttlMs, maxAgeMs), at)) return undefined
    entries.delete(key)
    entries.set(key, entry)
    return entry.value
  }

  function resolveTtl(entryOptions: LocalCacheEntryOptions | undefined): number {
    const own = entryOptions?.ttlMs
    if (own === undefined) return ttlMs
    assertPositive('ttlMs', own)
    if (own > ttlMs) throw new RangeError(`local cache ttlMs of one entry must be at most the cache's own ${ttlMs}`)
    return own
  }

  return {
    async read(key, load, entryOptions) {
      const ownTtlMs = resolveTtl(entryOptions)
      const startedAt = readClock()
      const held = use(key, ownTtlMs, startedAt)
      if (held !== undefined) return held
      const order = ++lastOrder
      const value = await load()
      if (isFailure?.(value)) return value
      const at = readClock()
      if (mayStore(key, order)) store(key, { value, order, startedAt, ttlMs: ownTtlMs }, at)
      return value
    },

    peek(key) {
      return use(key, ttlMs, readClock())
    },

    set(key, value, entryOptions) {
      const ownTtlMs = resolveTtl(entryOptions)
      if (isFailure?.(value)) return
      const at = readClock()
      invalidate(key)
      store(key, { value, order: ++lastOrder, startedAt: at, ttlMs: ownTtlMs }, at)
    },

    delete: invalidate,
    clear,

    size() {
      dropExpired(readClock())
      return entries.size
    },
  }
}

function isYounger(entry: { readonly startedAt: number }, maxAgeMs: number, at: number): boolean {
  return at - entry.startedAt < maxAgeMs
}

function assertPositive(name: string, value: number): void {
  if (Number.isSafeInteger(value) && value > 0) return
  throw new RangeError(`local cache ${name} must be a positive safe integer`)
}
