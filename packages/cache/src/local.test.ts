import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLocalCache, type LocalCacheOptions } from './local.js'

const START = 1_000
const TTL = 100

/** A cache on a clock that moves only when the test moves it. */
function setup<Value = string>(options: Partial<LocalCacheOptions<Value>> = {}) {
  const clock = { at: START }
  const cache = createLocalCache<Value>({ maxEntries: 10, ttlMs: TTL, now: () => clock.at, ...options })
  return { cache, clock }
}

/** A load that the test settles by hand. */
function createSlowLoad<Value = string>() {
  let answer = (_value: Value) => {}
  let fail = (_error: Error) => {}
  const promise = new Promise<Value>((resolve, reject) => {
    answer = resolve
    fail = reject
  })
  return { load: vi.fn(() => promise), answer, fail }
}

const answers = <Value>(value: Value) => vi.fn(async () => value)

describe('an invalidation while a load is running', () => {
  it('delete: the load answers its caller and is not stored', async () => {
    const { cache } = setup()
    const slow = createSlowLoad()
    const read = cache.read('k', slow.load)
    cache.delete('k')
    slow.answer('outdated')
    await expect(read).resolves.toBe('outdated')
    expect(cache.peek('k')).toBeUndefined()
  })

  it('clear: no running load is stored, whatever its key', async () => {
    const { cache } = setup()
    const [a, b] = [createSlowLoad(), createSlowLoad()]
    const reads = [cache.read('a', a.load), cache.read('b', b.load)]
    cache.clear()
    a.answer('outdated')
    b.answer('outdated')
    await Promise.all(reads)
    expect(cache.size()).toBe(0)
  })

  it('set: the older answer does not replace the value, also after the value was evicted', async () => {
    const { cache } = setup({ maxEntries: 1 })
    const [first, second] = [createSlowLoad(), createSlowLoad()]
    const reads = [cache.read('k', first.load), cache.read('k', second.load)]
    cache.set('k', 'written')
    first.answer('outdated')
    await reads[0]
    expect(cache.peek('k')).toBe('written')
    await cache.read('other', answers('x'))
    second.answer('outdated')
    await reads[1]
    expect(cache.peek('k')).toBeUndefined()
    expect(cache.peek('other')).toBe('x')
  })

  it('a load that starts after it is stored, and the older one still is not, also once that value was evicted', async () => {
    const { cache } = setup({ maxEntries: 1 })
    const slow = createSlowLoad()
    const read = cache.read('k', slow.load)
    cache.delete('k')
    await cache.read('k', answers('new'))
    expect(cache.peek('k')).toBe('new')
    await cache.read('other', answers('x'))
    slow.answer('outdated')
    await read
    expect(cache.peek('k')).toBeUndefined()
  })

  it('deleting one key does not stop the load of another', async () => {
    const { cache } = setup()
    const slow = createSlowLoad()
    const read = cache.read('k', slow.load)
    cache.delete('other')
    slow.answer('v')
    await read
    expect(cache.peek('k')).toBe('v')
  })

  it('is remembered after any number of other deletes', async () => {
    const { cache } = setup({ maxEntries: 3 })
    const slow = createSlowLoad()
    const read = cache.read('k', slow.load)
    cache.delete('k')
    for (let index = 0; index < 50; index += 1) cache.delete(`other-${index}`)
    slow.answer('outdated')
    await read
    expect(cache.peek('k')).toBeUndefined()
  })

  it('is remembered for a key that is deleted again', async () => {
    const { cache } = setup({ maxEntries: 2 })
    cache.delete('k')
    cache.delete('a')
    const slow = createSlowLoad()
    const read = cache.read('k', slow.load)
    for (const key of ['k', 'b', 'c']) cache.delete(key)
    slow.answer('outdated')
    await read
    expect(cache.peek('k')).toBeUndefined()
  })

  it('keeps at most maxEntries records: one key more, and older loads of every key are not stored', async () => {
    const { cache } = setup({ maxEntries: 3 })
    const [kept, dropped] = [createSlowLoad(), createSlowLoad()]
    const reads = [cache.read('kept', kept.load), cache.read('dropped', dropped.load)]
    for (const key of ['a', 'b', 'c', 'c', 'c']) cache.delete(key)
    kept.answer('v')
    await reads[0]
    expect(cache.peek('kept')).toBe('v')
    cache.delete('d')
    dropped.answer('v')
    await expect(reads[1]).resolves.toBe('v')
    expect(cache.peek('dropped')).toBeUndefined()
    await cache.read('dropped', answers('new'))
    expect(cache.peek('dropped')).toBe('new')
  })
})

describe('failures', () => {
  it('a load that rejects or throws is passed on and not stored', async () => {
    const { cache } = setup()
    const error = new Error('upstream is down')
    await expect(cache.read('k', () => Promise.reject(error))).rejects.toBe(error)
    await expect(cache.read('k', () => { throw error })).rejects.toBe(error)
    expect(cache.size()).toBe(0)
    await expect(cache.read('k', answers('v'))).resolves.toBe('v')
  })

  it('an answer isFailure names is returned and not stored', async () => {
    const { cache } = setup<{ ok: boolean }>({ isFailure: (value) => !value.ok })
    const load = vi.fn(async () => ({ ok: false }))
    await expect(cache.read('k', load)).resolves.toEqual({ ok: false })
    await expect(cache.read('k', load)).resolves.toEqual({ ok: false })
    expect(load).toHaveBeenCalledTimes(2)
    await cache.read('k', answers({ ok: true }))
    expect(cache.peek('k')).toEqual({ ok: true })
  })

  it('an error thrown by isFailure is passed on, and the answer is not stored', async () => {
    const { cache } = setup({ isFailure: () => { throw new Error('unknown answer') } })
    await expect(cache.read('k', answers('v'))).rejects.toThrow('unknown answer')
    expect(() => cache.set('k', 'v')).toThrow('unknown answer')
    expect(cache.size()).toBe(0)
  })

  it('a failed refresh leaves a value that is still fresh', async () => {
    const { cache, clock } = setup({ isFailure: (value) => value === 'failed' })
    cache.set('k', 'v')
    clock.at += 50
    await expect(cache.read('k', () => Promise.reject(new Error('down')), { ttlMs: 10 })).rejects.toThrow('down')
    await expect(cache.read('k', answers('failed'), { ttlMs: 10 })).resolves.toBe('failed')
    expect(cache.peek('k')).toBe('v')
  })

  it('set does not store a failure and leaves the value that is there', () => {
    const { cache } = setup({ isFailure: (value) => value === 'failed' })
    cache.set('k', 'failed')
    expect(cache.peek('k')).toBeUndefined()
    cache.set('k', 'v')
    cache.set('k', 'failed')
    expect(cache.peek('k')).toBe('v')
  })
})

describe('age', () => {
  it('serves a value without a load until it is ttlMs old', async () => {
    const { cache, clock } = setup()
    const load = answers('v')
    await cache.read('k', load)
    clock.at = START + TTL - 1
    await expect(cache.read('k', load)).resolves.toBe('v')
    expect(load).toHaveBeenCalledTimes(1)
    clock.at = START + TTL
    expect(cache.peek('k')).toBeUndefined()
    await cache.read('k', load)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('counts from the start of the load', async () => {
    const { cache, clock } = setup()
    const slow = createSlowLoad()
    const read = cache.read('k', slow.load)
    clock.at = START + 60
    slow.answer('v')
    await read
    clock.at = START + TTL - 1
    expect(cache.peek('k')).toBe('v')
    clock.at = START + TTL
    expect(cache.peek('k')).toBeUndefined()
  })

  it('an answer that took ttlMs or longer is returned, not stored, and pushes nothing out', async () => {
    const { cache, clock } = setup({ maxEntries: 1 })
    const slow = createSlowLoad()
    const read = cache.read('k', slow.load)
    clock.at = START + TTL
    cache.set('other', 'x')
    slow.answer('v')
    await expect(read).resolves.toBe('v')
    expect(cache.peek('k')).toBeUndefined()
    expect(cache.peek('other')).toBe('x')
  })

  it('reading a value does not make it younger', async () => {
    const { cache, clock } = setup()
    cache.set('k', 'v')
    clock.at = START + 90
    expect(cache.peek('k')).toBe('v')
    await cache.read('k', answers('unused'))
    clock.at = START + TTL
    expect(cache.peek('k')).toBeUndefined()
  })

  it('a shorter ttlMs ends the stored value earlier, for read and for set', async () => {
    const { cache, clock } = setup()
    await cache.read('read', answers('v'), { ttlMs: 10 })
    cache.set('set', 'v', { ttlMs: 10 })
    clock.at = START + 9
    expect([cache.peek('read'), cache.peek('set')]).toEqual(['v', 'v'])
    clock.at = START + 10
    expect([cache.peek('read'), cache.peek('set')]).toEqual([undefined, undefined])
  })

  it('a shorter ttlMs is not served an older value, and other callers still are', async () => {
    const { cache, clock } = setup()
    cache.set('k', 'v')
    clock.at = START + 50
    const slow = createSlowLoad()
    const read = cache.read('k', slow.load, { ttlMs: 50 })
    expect(slow.load).toHaveBeenCalledTimes(1)
    await expect(cache.read('k', answers('unused'), { ttlMs: 51 })).resolves.toBe('v')
    slow.answer('new')
    await expect(read).resolves.toBe('new')
    expect(cache.peek('k')).toBe('new')
  })

  it('uses Date.now by default', async () => {
    vi.useFakeTimers({ now: START })
    const cache = createLocalCache<string>({ maxEntries: 1, ttlMs: TTL })
    cache.set('k', 'v')
    vi.setSystemTime(START + TTL - 1)
    expect(cache.peek('k')).toBe('v')
    vi.setSystemTime(START + TTL)
    expect(cache.peek('k')).toBeUndefined()
  })

  afterEach(() => {
    vi.useRealTimers()
  })
})

describe('a clock that goes backwards', () => {
  it('ends every value, also when the clock stays past the time the value was stored', () => {
    const { cache, clock } = setup()
    cache.set('k', 'v')
    clock.at = START + 90
    expect(cache.peek('k')).toBe('v')
    clock.at = START + 20
    expect(cache.peek('k')).toBeUndefined()
    cache.set('k', 'new')
    expect(cache.peek('k')).toBe('new')
  })

  it('the answer of a load it interrupts is returned and not stored', async () => {
    const { cache, clock } = setup()
    const slow = createSlowLoad()
    const read = cache.read('k', slow.load)
    clock.at = START - 500
    slow.answer('v')
    await expect(read).resolves.toBe('v')
    clock.at = START + 1
    expect(cache.peek('k')).toBeUndefined()
  })
})

describe('concurrent reads of one key', () => {
  it('each load, so a load that never ends holds up no other read', async () => {
    const { cache } = setup()
    const hung = createSlowLoad()
    void cache.read('k', hung.load)
    const load = answers('v')
    await expect(cache.read('k', load)).resolves.toBe('v')
    expect(hung.load).toHaveBeenCalledTimes(1)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('the load that started last decides, in whichever order they end, also within one millisecond', async () => {
    for (const newerEndsFirst of [true, false]) {
      const { cache } = setup()
      const [older, newer] = [createSlowLoad(), createSlowLoad()]
      const reads = { older: cache.read('k', older.load), newer: cache.read('k', newer.load) }
      const end = {
        older: async () => { older.answer('older'); await reads.older },
        newer: async () => { newer.answer('newer'); await reads.newer },
      }
      for (const name of newerEndsFirst ? ['newer', 'older'] as const : ['older', 'newer'] as const) await end[name]()
      expect(cache.peek('k')).toBe('newer')
      await expect(reads.older).resolves.toBe('older')
    }
  })

  it('a newer load that fails does not stop the older one', async () => {
    const { cache } = setup()
    const older = createSlowLoad()
    const read = cache.read('k', older.load)
    await expect(cache.read('k', () => Promise.reject(new Error('down')))).rejects.toThrow('down')
    older.answer('older')
    await read
    expect(cache.peek('k')).toBe('older')
  })
})

describe('undefined and other empty values', () => {
  it('undefined from a load is returned, not stored, and ends an older value', async () => {
    const { cache } = setup<string | undefined>()
    const load = answers(undefined)
    await expect(cache.read('k', load)).resolves.toBeUndefined()
    await cache.read('k', load)
    expect(load).toHaveBeenCalledTimes(2)
    expect(cache.size()).toBe(0)

    const [older, newer] = [createSlowLoad<string | undefined>(), createSlowLoad<string | undefined>()]
    const reads = [cache.read('k', older.load), cache.read('k', newer.load)]
    older.answer('v')
    await reads[0]
    expect(cache.peek('k')).toBe('v')
    newer.answer(undefined)
    await reads[1]
    expect(cache.peek('k')).toBeUndefined()
  })

  it('set with undefined deletes the key', () => {
    const { cache } = setup<string | undefined>()
    cache.set('k', 'v')
    cache.set('k', undefined)
    expect(cache.size()).toBe(0)
  })

  it('null, false, 0 and an empty string are values', async () => {
    for (const value of [null, false, 0, '']) {
      const { cache } = setup<unknown>()
      const load = answers<unknown>(value)
      await cache.read('k', load)
      await expect(cache.read('k', load)).resolves.toBe(value)
      expect(load).toHaveBeenCalledTimes(1)
      expect(cache.peek('k')).toBe(value)
    }
  })
})

describe('the limit', () => {
  it('the least recently used value goes first; read and peek both count as a use', async () => {
    const { cache } = setup({ maxEntries: 3 })
    for (const key of ['a', 'b', 'c']) cache.set(key, key)
    cache.peek('a')
    await cache.read('b', answers('unused'))
    cache.set('d', 'd')
    expect(cache.size()).toBe(3)
    expect(['a', 'b', 'c', 'd'].map((key) => cache.peek(key))).toEqual(['a', 'b', undefined, 'd'])
  })

  it('a slow load is stored, however many other values came and went while it ran', async () => {
    const { cache } = setup({ maxEntries: 3 })
    const slow = createSlowLoad()
    const read = cache.read('slow', slow.load)
    for (let index = 0; index < 20; index += 1) await cache.read(`other-${index}`, answers('v'))
    slow.answer('v')
    await read
    expect(cache.peek('slow')).toBe('v')
  })

  it('replacing a value pushes no other out', () => {
    const { cache } = setup({ maxEntries: 2 })
    cache.set('a', 'a')
    cache.set('b', 'b')
    cache.set('b', 'new')
    expect([cache.peek('a'), cache.peek('b')]).toEqual(['a', 'new'])
  })

  it('an expired value goes before a fresh one, however recently it was used', () => {
    const { cache, clock } = setup({ maxEntries: 2 })
    cache.set('fresh', 'v')
    cache.set('short', 'v', { ttlMs: 10 })
    cache.peek('short')
    clock.at = START + 10
    expect(cache.size()).toBe(1)
    cache.set('short', 'v', { ttlMs: 10 })
    clock.at = START + 20
    cache.set('new', 'v')
    expect([cache.peek('fresh'), cache.peek('new')]).toEqual(['v', 'v'])
  })

  it('a value too old for one caller is not used by it', async () => {
    const { cache, clock } = setup({ maxEntries: 2 })
    cache.set('a', 'a')
    cache.set('b', 'b')
    clock.at = START + 50
    await expect(cache.read('a', () => Promise.reject(new Error('down')), { ttlMs: 10 })).rejects.toThrow('down')
    cache.set('c', 'c')
    expect([cache.peek('a'), cache.peek('b')]).toEqual([undefined, 'b'])
  })
})

describe('invalid numbers', () => {
  const INVALID = [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, '10', null] as number[]

  it('maxEntries and ttlMs must be positive safe integers', () => {
    for (const invalid of [...INVALID, undefined as never]) {
      expect(() => createLocalCache({ maxEntries: invalid, ttlMs: 1 })).toThrow(RangeError)
      expect(() => createLocalCache({ maxEntries: 1, ttlMs: invalid })).toThrow(RangeError)
    }
    expect(() => createLocalCache({ maxEntries: 1, ttlMs: Number.MAX_SAFE_INTEGER })).not.toThrow()
  })

  it('a ttlMs that is invalid or above the cache\'s own is refused before anything is served, loaded or stored', async () => {
    const { cache } = setup()
    cache.set('held', 'v')
    const load = answers('new')
    for (const ttlMs of [...INVALID, TTL + 1]) {
      await expect(cache.read('held', load, { ttlMs })).rejects.toThrow(RangeError)
      await expect(cache.read('missing', load, { ttlMs })).rejects.toThrow(RangeError)
      expect(() => cache.set('held', 'new', { ttlMs })).toThrow(RangeError)
    }
    expect(load).not.toHaveBeenCalled()
    expect(cache.peek('held')).toBe('v')
    await expect(cache.read('missing', load, { ttlMs: TTL })).resolves.toBe('new')
    await expect(cache.read('held', load, { ttlMs: undefined })).resolves.toBe('v')
  })
})

it('returns the stored value itself, not a copy', async () => {
  const { cache } = setup<{ id: number }>()
  const value = { id: 7 }
  await cache.read('k', answers(value))
  expect(cache.peek('k')).toBe(value)
})
