import { expect, it } from 'vitest'
import type { SnapshotEntry, SnapshotStore } from '../snapshot.js'

const entry = (name: string, at: number, value: unknown = at): SnapshotEntry => ({ name, at, value: JSON.stringify(value) })

const byName = (a: SnapshotEntry, b: SnapshotEntry) => (a.name < b.name ? -1 : 1)

/** Test code: what every snapshot store must do. `createStore` returns an empty store. */
export function testSnapshotStore(createStore: () => SnapshotStore): void {
  it('returns what was kept and leaves out names that were not', async () => {
    const store = createStore()
    await expect(store.keep([entry('home', 1, { a: [1] }), entry('menu', 2)])).resolves.toEqual(['home', 'menu'])
    const stored = await store.read(['menu', 'nothing', 'home'])
    expect([...stored].sort(byName)).toEqual([{ name: 'home', at: 1, value: '{"a":[1]}' }, entry('menu', 2)])
    await expect(store.read(['nothing'])).resolves.toEqual([])
  })

  it('keeps an entry unless the stored one is later; an equal time replaces', async () => {
    const store = createStore()
    await store.keep([entry('home', 5, 'first')])
    await expect(store.keep([entry('home', 4, 'earlier')])).resolves.toEqual([])
    await expect(store.read(['home'])).resolves.toEqual([entry('home', 5, 'first')])
    await expect(store.keep([entry('home', 5, 'equal')])).resolves.toEqual(['home'])
    await expect(store.read(['home'])).resolves.toEqual([entry('home', 5, 'equal')])
    await expect(store.keep([entry('home', 6, 'later')])).resolves.toEqual(['home'])
    await expect(store.read(['home'])).resolves.toEqual([entry('home', 6, 'later')])
  })

  it('decides for each entry of a call and reports the names it kept', async () => {
    const store = createStore()
    await store.keep([entry('a', 5), entry('b', 1)])
    await expect(store.keep([entry('a', 2), entry('b', 2), entry('c', 2)])).resolves.toEqual(['b', 'c'])
    const stored = await store.read(['a', 'b', 'c'])
    expect([...stored].sort(byName)).toEqual([entry('a', 5), entry('b', 2), entry('c', 2)])
  })

  it('takes a call without entries or names', async () => {
    const store = createStore()
    await expect(store.keep([])).resolves.toEqual([])
    await expect(store.read([])).resolves.toEqual([])
  })

  it('takes any non-empty name', async () => {
    const store = createStore()
    const names = ['__proto__', 'constructor', 'a:b/c d', '日本語']
    await store.keep(names.map((name) => entry(name, 1, name)))
    const stored = await store.read(names)
    expect([...stored].sort(byName)).toEqual(names.map((name) => entry(name, 1, name)).sort(byName))
  })

  it('keeps and reads hundreds of entries in one call', async () => {
    const store = createStore()
    const entries = Array.from({ length: 300 }, (_, i) => entry(`page-${String(i).padStart(3, '0')}`, i))
    const names = entries.map(({ name }) => name)
    await expect(store.keep(entries)).resolves.toEqual(names)
    const stored = await store.read(names)
    expect([...stored].sort(byName)).toEqual(entries)
  })

  it.each([
    ['an empty name', entry('', 9)],
    ['a time that is not a number', entry('bad', Number.NaN)],
    ['an infinite time', entry('bad', Number.POSITIVE_INFINITY)],
    ['a value that is not text', { name: 'bad', at: 9, value: { a: 1 } as unknown as string }],
    ['a name that is there twice', entry('home', 9)],
  ])('refuses the whole call for %s', async (_case, invalid) => {
    const store = createStore()
    await store.keep([entry('home', 1)])
    await expect(store.keep([entry('home', 2), entry('menu', 2), invalid])).rejects.toThrow(/snapshot/i)
    await expect(store.read(['home', 'menu'])).resolves.toEqual([entry('home', 1)])
  })

  it('refuses to read an empty name', async () => {
    await expect(createStore().read(['home', ''])).rejects.toThrow(/snapshot name/i)
  })

  it('does not share objects with its callers', async () => {
    const store = createStore()
    const mine = { name: 'home', at: 1, value: '"kept"' }
    await store.keep([mine])
    mine.at = 99
    mine.value = '"changed"'
    const [first] = (await store.read(['home'])) as readonly { value: string }[]
    expect(first).toEqual(entry('home', 1, 'kept'))
    if (first !== undefined) first.value = '"changed"'
    await expect(store.read(['home'])).resolves.toEqual([entry('home', 1, 'kept')])
  })
}
