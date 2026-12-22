import { describe, expect, it } from 'vitest'
import { createMemoryEdgeStore } from './memory.js'

const key = (path: string) => new Request('https://www.example.test' + path)
const page = (body: BodyInit, maxAge = 60) => new Response(body, { headers: { 'cache-control': `s-maxage=${maxAge}` } })
const text = async (response: Response | undefined) => response?.text()

describe('createMemoryEdgeStore', () => {
  it('returns a new response with the stored status, headers and body for every match', async () => {
    const store = createMemoryEdgeStore({ maxEntries: 2 })
    const headers = { 'cache-control': 's-maxage=60', 'x-page': 'yes' }
    await store.put(key('/a'), new Response('gone', { status: 410, statusText: 'Left', headers }))
    for (let visit = 0; visit < 2; visit += 1) {
      const match = await store.match(key('/a'))
      expect(match?.status).toBe(410)
      expect(match?.statusText).toBe('Left')
      expect(match?.headers.get('x-page')).toBe('yes')
      expect(await text(match)).toBe('gone')
      match?.headers.set('x-page', 'changed by one visitor')
    }
    expect(await store.match(key('/b'))).toBeUndefined()
  })

  it('keeps an entry for the lifetime in its own Cache-Control, by the given clock', async () => {
    let now = 1_000
    const store = createMemoryEdgeStore({ maxEntries: 2, now: () => now })
    await store.put(key('/a'), page('a', 60))
    now += 59_999
    expect(await text(await store.match(key('/a')))).toBe('a')
    now += 1
    expect(await store.match(key('/a'))).toBeUndefined()
  })

  it('drops the entry stored first when it is full', async () => {
    const store = createMemoryEdgeStore({ maxEntries: 2 })
    await store.put(key('/a'), page('a1'))
    await store.put(key('/b'), page('b'))
    await store.put(key('/a'), page('a2')) // replaces its entry, and is now the newest
    await store.put(key('/c'), page('c'))
    expect(await text(await store.match(key('/a')))).toBe('a2')
    expect(await store.match(key('/b'))).toBeUndefined()
    expect(await text(await store.match(key('/c')))).toBe('c')
  })

  it('refuses a response that names no shared lifetime', async () => {
    const store = createMemoryEdgeStore({ maxEntries: 2 })
    await expect(store.put(key('/a'), new Response('a'))).rejects.toBeInstanceOf(TypeError)
    expect(await store.match(key('/a'))).toBeUndefined()
  })

  it('keeps the old entry when the new body fails', async () => {
    const store = createMemoryEdgeStore({ maxEntries: 2 })
    await store.put(key('/a'), page('whole'))
    const broken = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error('source failed'))
      },
    })
    await expect(store.put(key('/a'), page(broken))).rejects.toThrow('source failed')
    expect(await text(await store.match(key('/a')))).toBe('whole')
  })

  it.each([0, -1, 1.5, Number.NaN, Infinity])('refuses maxEntries %s', (maxEntries) => {
    expect(() => createMemoryEdgeStore({ maxEntries })).toThrow(RangeError)
  })
})
