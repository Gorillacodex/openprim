import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import { createSnapshots, type Snapshot, type SnapshotStore } from './snapshot.js'
import { createMemorySnapshotStore } from './snapshot/memory.js'

/** Snapshots on a memory store that counts its calls, with a clock the test moves. */
function setup(store: SnapshotStore = createMemorySnapshotStore()) {
  const clock = { time: 1_000 }
  const keep = vi.fn(store.keep)
  const read = vi.fn(store.read)
  const counted: SnapshotStore = { keep, read }
  return { clock, keep, read, store: counted, snapshots: createSnapshots({ store: counted, now: () => clock.time }) }
}

/** A derivation the test finishes by hand. */
function pending<T>() {
  let finish!: (value: T) => void
  const result = new Promise<T>((resolve) => {
    finish = resolve
  })
  return { derive: () => result, finish }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('read and refresh', () => {
  it('has nothing before the first refresh, then returns the kept value and its time', async () => {
    const { snapshots } = setup()
    await expect(snapshots.read('home')).resolves.toBeUndefined()

    await expect(snapshots.refresh('home', async () => ({ posts: 3 }))).resolves.toEqual({
      at: 1_000,
      value: { posts: 3 },
      kept: true,
    })
    await expect(snapshots.read('home')).resolves.toEqual({ at: 1_000, value: { posts: 3 } })
    await expect(snapshots.read('menu')).resolves.toBeUndefined()
  })

  it.each(['constructor', 'toString', '__proto__'])('has nothing under the name %s, which every object inherits', async (name) => {
    const { snapshots } = setup()
    await expect(snapshots.read(name)).resolves.toBeUndefined()
    await snapshots.refresh(name, async () => 'v')
    await expect(snapshots.read(name)).resolves.toEqual({ at: 1_000, value: 'v' })
  })

  it('takes the time before derive starts, not when it ends', async () => {
    const { clock, snapshots } = setup()
    const order: string[] = []
    const timed = createSnapshots({
      store: createMemorySnapshotStore(),
      now: () => {
        order.push('now')
        return clock.time
      },
    })
    const derive = async () => {
      order.push('derive')
      clock.time = 9_000
      return 'v'
    }
    await expect(timed.refresh('home', derive)).resolves.toMatchObject({ at: 1_000 })
    expect(order).toEqual(['now', 'derive'])

    clock.time = 1_000
    await expect(snapshots.refreshMany(['home'], async () => ({ home: await derive() }))).resolves.toMatchObject({
      home: { at: 1_000 },
    })
  })

  it('uses Date.now by default', async () => {
    vi.useFakeTimers({ now: 123_456 })
    const snapshots = createSnapshots({ store: createMemorySnapshotStore() })
    await expect(snapshots.refresh('home', async () => 1)).resolves.toMatchObject({ at: 123_456 })
  })

  it('has no expiry: a snapshot of any age is returned with its time', async () => {
    const { clock, snapshots } = setup()
    await snapshots.refresh('home', async () => 'old')
    clock.time += 10 * 365 * 24 * 3_600_000
    await expect(snapshots.read('home')).resolves.toEqual({ at: 1_000, value: 'old' })
  })

  it('returns from refresh what a reader gets, not the object derive made', async () => {
    const { snapshots } = setup()
    const derived = { on: new Date(0), skipped: undefined }
    const refreshed = await snapshots.refresh('home', async () => derived)
    const read = await snapshots.read('home')
    expect(refreshed.value).toStrictEqual({ on: '1970-01-01T00:00:00.000Z' })
    expect(read?.value).toStrictEqual(refreshed.value)
  })
})

describe('two writers of one name', () => {
  it('a slow derivation that read old data does not replace a faster one that read newer data', async () => {
    const { clock, snapshots } = setup()
    const slow = pending<string>()
    const fast = pending<string>()

    clock.time = 1
    const older = snapshots.refresh('home', slow.derive)
    clock.time = 2
    const newer = snapshots.refresh('home', fast.derive)
    clock.time = 3
    fast.finish('new data')
    await expect(newer).resolves.toEqual({ at: 2, value: 'new data', kept: true })
    clock.time = 4
    slow.finish('old data')

    await expect(older).resolves.toEqual({ at: 1, value: 'old data', kept: false })
    await expect(snapshots.read('home')).resolves.toEqual({ at: 2, value: 'new data' })
  })

  it('when the older derivation finishes first, the newer one replaces it', async () => {
    const { clock, snapshots } = setup()
    const slow = pending<string>()
    const fast = pending<string>()

    clock.time = 1
    const older = snapshots.refresh('home', fast.derive)
    clock.time = 2
    const newer = snapshots.refresh('home', slow.derive)
    clock.time = 3
    fast.finish('old data')
    await expect(older).resolves.toEqual({ at: 1, value: 'old data', kept: true })
    await expect(snapshots.read('home')).resolves.toEqual({ at: 1, value: 'old data' })
    slow.finish('new data')

    await expect(newer).resolves.toEqual({ at: 2, value: 'new data', kept: true })
    await expect(snapshots.read('home')).resolves.toEqual({ at: 2, value: 'new data' })
  })

  it('orders by the caller\'s own `at` when the clocks of the writers differ', async () => {
    const { store } = setup()
    const ahead = createSnapshots({ store, now: () => 60_000 })
    const behind = createSnapshots({ store, now: () => 0 })

    await ahead.refresh('home', async () => 'commit 7', { at: 7 })
    await expect(behind.refresh('home', async () => 'commit 8', { at: 8 })).resolves.toMatchObject({ at: 8, kept: true })
    await expect(ahead.refreshMany(['home'], async () => ({ home: 'commit 7' }), { at: 7 })).resolves.toMatchObject({
      home: { at: 7, kept: false },
    })
    await expect(ahead.read('home')).resolves.toEqual({ at: 8, value: 'commit 8' })
  })
})

describe('several names in one call', () => {
  it('derives once, keeps in one call, and gives every snapshot the same time', async () => {
    const { keep, snapshots } = setup()
    const derive = vi.fn(async () => ({ home: ['a'], menu: { items: 2 } }))
    await expect(snapshots.refreshMany(['home', 'menu'], derive)).resolves.toEqual({
      home: { at: 1_000, value: ['a'], kept: true },
      menu: { at: 1_000, value: { items: 2 }, kept: true },
    })
    expect(derive).toHaveBeenCalledTimes(1)
    expect(keep).toHaveBeenCalledTimes(1)
  })

  it('decides per name which snapshot is replaced', async () => {
    const { snapshots } = setup()
    await snapshots.refresh('menu', async () => 'newer menu', { at: 5 })
    const refreshed = await snapshots.refreshMany(['home', 'menu'], async () => ({ home: 'home', menu: 'older menu' }), {
      at: 4,
    })
    expect(refreshed.home.kept).toBe(true)
    expect(refreshed.menu).toEqual({ at: 4, value: 'older menu', kept: false })
    await expect(snapshots.read('menu')).resolves.toEqual({ at: 5, value: 'newer menu' })
  })

  it('reads several names in one call and leaves out the ones that were never kept', async () => {
    const { read, snapshots } = setup()
    await snapshots.refreshMany(['home', 'menu'], async () => ({ home: 'h', menu: null }))
    const views = await snapshots.readMany<{ home: string; menu: null; footer: string }>(['home', 'menu', 'footer'])
    expect(views).toStrictEqual({ home: { at: 1_000, value: 'h' }, menu: { at: 1_000, value: null } })
    expect(read).toHaveBeenCalledTimes(1)
    expectTypeOf(views.home).toEqualTypeOf<Snapshot<string> | undefined>()
  })

  it.each([
    ['omits a name', { home: 'x' }],
    ['returns undefined for a name', { home: 'x', menu: undefined }],
    ['returns a name that was not asked for', { home: 'x', menu: 'y', footer: 'z' }],
  ])('keeps nothing when derive %s', async (_case, derived) => {
    const { keep, snapshots } = setup()
    await snapshots.refreshMany(['home', 'menu'], async () => ({ home: 'last', menu: 'last' }))
    keep.mockClear()
    const refresh = snapshots.refreshMany<Record<string, unknown>>(['home', 'menu'], async () => derived)
    await expect(refresh).rejects.toThrow(TypeError)
    await expect(refresh).rejects.toThrow(/"(menu|footer)"/)
    expect(keep).not.toHaveBeenCalled()
    await expect(snapshots.read('home')).resolves.toMatchObject({ value: 'last' })
  })

  it('does not take an omitted name from the prototype of the result', async () => {
    const { snapshots } = setup()
    const derive = async () => Object.create({ home: 'inherited' }) as Record<string, unknown>
    await expect(snapshots.refreshMany(['home'], derive)).rejects.toThrow(TypeError)
  })
})

describe('failures', () => {
  it.each(['refresh', 'refreshMany'] as const)('%s passes on the error of derive and keeps the last snapshot', async (method) => {
    const { clock, keep, snapshots } = setup()
    await snapshots.refresh('home', async () => 'last')
    keep.mockClear()
    clock.time = 2_000
    const failure = new Error('query failed')
    const derive = async () => {
      throw failure
    }
    const refresh = method === 'refresh' ? snapshots.refresh('home', derive) : snapshots.refreshMany(['home'], derive)
    await expect(refresh).rejects.toBe(failure)
    expect(keep).not.toHaveBeenCalled()
    await expect(snapshots.read('home')).resolves.toEqual({ at: 1_000, value: 'last' })
  })

  it.each([
    ['undefined', undefined],
    ['a function', () => 1],
    ['a symbol', Symbol('s')],
    ['a bigint', 1n],
  ])('refuses %s as a derived value and keeps the last snapshot', async (_kind, derived) => {
    const { snapshots } = setup()
    await snapshots.refresh('home', async () => 'last')
    await expect(snapshots.refresh<unknown>('home', async () => derived)).rejects.toThrow(TypeError)
    await expect(snapshots.read('home')).resolves.toMatchObject({ value: 'last' })
  })

  it.each([null, false, 0, ''])('keeps %j, which is a value', async (value) => {
    const { snapshots } = setup()
    await snapshots.refresh('home', async () => value)
    await expect(snapshots.read('home')).resolves.toEqual({ at: 1_000, value })
  })

  it('passes on the errors of the store', async () => {
    const failure = new Error('store is down')
    const down = async () => {
      throw failure
    }
    const snapshots = createSnapshots({ store: { keep: down, read: down } })
    await expect(snapshots.refresh('home', async () => 1)).rejects.toBe(failure)
    await expect(snapshots.read('home')).rejects.toBe(failure)
  })
})

describe('invalid input', () => {
  it.each([[''], [undefined], [7]])('refuses the name %j before it derives or calls the store', async (invalid) => {
    const { keep, read, snapshots } = setup()
    const name = invalid as string
    const derive = vi.fn(async () => ({}))
    await expect(snapshots.read(name)).rejects.toThrow(TypeError)
    await expect(snapshots.readMany(['home', name])).rejects.toThrow(TypeError)
    await expect(snapshots.refresh(name, derive)).rejects.toThrow(TypeError)
    await expect(snapshots.refreshMany<Record<string, unknown>>(['home', name], derive)).rejects.toThrow(TypeError)
    for (const call of [keep, read, derive]) expect(call).not.toHaveBeenCalled()
  })

  it('refuses the same name twice in one refresh before it derives', async () => {
    const { snapshots } = setup()
    const derive = vi.fn(async () => ({ home: 1 }))
    await expect(snapshots.refreshMany(['home', 'home'], derive)).rejects.toThrow(TypeError)
    expect(derive).not.toHaveBeenCalled()
  })

  it.each([[Number.NaN], [Number.POSITIVE_INFINITY], ['5'], [null], [5n]])('refuses the time %s before it derives', async (invalid) => {
    const at = invalid as number
    const derive = vi.fn(async () => 1)
    const { store, snapshots } = setup()
    await expect(snapshots.refresh('home', derive, { at })).rejects.toThrow(TypeError)
    await expect(createSnapshots({ store, now: () => at }).refresh('home', derive)).rejects.toThrow(TypeError)
    expect(derive).not.toHaveBeenCalled()
  })
})
