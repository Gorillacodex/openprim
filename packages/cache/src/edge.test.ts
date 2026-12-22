import { cacheHeaders } from '@openprim/util/http-cache-headers'
import { describe, expect, it, vi } from 'vitest'
import { createEdgeCache, type EdgeCacheFailure, type EdgeCacheOptions, type EdgeStore } from './edge.js'
import { createMemoryEdgeStore } from './edge/memory.js'

const get = (path = '/', headers: Record<string, string> = {}) =>
  new Request('https://www.example.test' + path, { headers })

/** A page that opts in for 600 seconds. */
function page(body: BodyInit | null = 'page', headers: Record<string, string> = {}, status = 200) {
  const response = new Response(body, { status, headers: cacheHeaders({ cdn: { maxAge: 600 } }) })
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value)
  return response
}

/** One edge cache on a memory store, with everything a test wants to look at. */
function createSite(own: Partial<EdgeCacheOptions> = {}) {
  const site = { version: 'v1', now: 0 }
  const store = own.store ?? createMemoryEdgeStore({ maxEntries: 100, now: () => site.now })
  const match = vi.spyOn(store, 'match')
  const put = vi.spyOn(store, 'put')
  const failures: EdgeCacheFailure[] = []
  const edge = createEdgeCache({
    version: () => site.version,
    deployId: 'deploy-1',
    bypass: () => false,
    onFailure: (failure) => { failures.push(failure) },
    ...own,
    store,
  })
  return Object.assign(site, { edge, store, match, put, failures, operations: () => failures.map((each) => each.operation) })
}

/** Sends the request twice and says whether the second answer came from the cache. */
async function isCached(edge: ReturnType<typeof createSite>['edge'], request: () => Request, render: () => Response) {
  const spy = vi.fn(render)
  await (await edge.respond(request(), spy)).text()
  await (await edge.respond(request(), spy)).text()
  return spy.mock.calls.length === 1
}

/** The one header of a stored copy that is not its Cache-Control. */
function internalHeaderOf(put: ReturnType<typeof createSite>['put']): string {
  const names = [...put.mock.calls[0]![1].headers.keys()].filter((name) => name !== 'cache-control')
  expect(names).toHaveLength(1)
  return names[0]!
}

/** A body whose chunks a test sends by hand. */
function createSource() {
  let source: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start(controller) { source = controller } })
  return {
    body,
    send: (chunk: string) => { source.enqueue(new TextEncoder().encode(chunk)) },
    end: () => { source.close() },
    fail: (error: Error) => { source.error(error) },
  }
}

describe('a hit', () => {
  it('answers without a render, with the status, headers and body of the page', async () => {
    const { edge, failures } = createSite()
    const headers = {
      'content-type': 'text/html; charset=utf-8',
      'content-language': 'he',
      etag: '"abc"',
      expires: 'Thu, 01 Jan 2026 00:00:00 GMT',
      vary: 'Accept-Encoding',
      'x-title': 'caf\u00e9 "quoted"',
      ...cacheHeaders({ cdn: { maxAge: 600 }, tags: ['route:home'] }),
    }
    const render = vi.fn(() => new Response('<p>\u05e9\u05dc\u05d5\u05dd</p>', { status: 404, statusText: 'Nothing here', headers }))
    const miss = await edge.respond(get('/a?b=1'), render)
    const hit = await edge.respond(get('/a?b=1'), render)

    expect(render).toHaveBeenCalledTimes(1)
    for (const answer of [miss, hit]) {
      expect(answer.status).toBe(404)
      expect(answer.statusText).toBe('Nothing here')
      expect([...answer.headers]).toEqual([...new Headers(headers)])
      expect(await answer.text()).toBe('<p>\u05e9\u05dc\u05d5\u05dd</p>')
    }
    expect(failures).toEqual([])
  })

  it('serves an answer without a body', async () => {
    const { edge } = createSite()
    const render = vi.fn(() => page(null, { location: 'https://www.example.test/new?a=1' }, 301))
    await edge.respond(get('/old?a=1'), render)
    const hit = await edge.respond(get('/old?a=1'), render)
    expect(render).toHaveBeenCalledTimes(1)
    expect(hit.status).toBe(301)
    expect(hit.headers.get('location')).toBe('https://www.example.test/new?a=1')
    expect(await hit.text()).toBe('')
  })

  it.each([
    [cacheHeaders({ cdn: { maxAge: 60 } }), 60],
    [cacheHeaders({ profile: 'generic', cdn: { maxAge: 60 } }), 60],
    [cacheHeaders({ profile: 'fastly', cdn: { maxAge: 60 } }), 60],
    [{ 'cache-control': 'max-age=600, s-maxage=60' }, 60],
    [{ 'cache-control': 'public, max-age=60' }, 60],
  ])('lasts exactly as long as the page says: %j', async (headers, seconds) => {
    const site = createSite()
    const render = vi.fn(() => new Response('page', { headers }))
    await site.edge.respond(get(), render)
    site.now = seconds * 1000 - 1
    await site.edge.respond(get(), render)
    expect(render).toHaveBeenCalledTimes(1)
    site.now = seconds * 1000
    await site.edge.respond(get(), render)
    expect(render).toHaveBeenCalledTimes(2)
  })

  it('belongs to one visitor: what the host does to an answer reaches neither the stored page nor the next visitor', async () => {
    const writes: Promise<void>[] = []
    const { edge } = createSite({ background: (write) => { writes.push(write) } })
    const render = vi.fn(() => page())
    const miss = await edge.respond(get(), render)
    miss.headers.set('set-cookie', 'session=first')
    await Promise.all(writes)
    const hit = await edge.respond(get(), render)
    expect(hit.headers.has('set-cookie')).toBe(false)
    hit.headers.set('set-cookie', 'session=second')
    expect((await edge.respond(get(), render)).headers.has('set-cookie')).toBe(false)
    expect(render).toHaveBeenCalledTimes(1)
  })
})

describe('the version', () => {
  it('a new version, and a new deploy, render the page again', async () => {
    const site = createSite()
    const render = vi.fn(() => page(`content of ${site.version}`))
    await site.edge.respond(get(), render)
    site.version = 'v2'
    expect(await (await site.edge.respond(get(), render)).text()).toBe('content of v2')
    expect(render).toHaveBeenCalledTimes(2)

    const nextDeploy = createSite({ store: site.store, deployId: 'deploy-2', version: () => 'v2' })
    await nextDeploy.edge.respond(get(), render)
    expect(render).toHaveBeenCalledTimes(3)
  })

  it('content that changes during a render is not served for the new version', async () => {
    const site = createSite()
    let content = 'old'
    const render = async () => {
      const read = content
      content = 'new'
      site.version = 'v2'
      await Promise.resolve()
      return page(read)
    }
    expect(await (await site.edge.respond(get(), render)).text()).toBe('old')
    expect(await (await site.edge.respond(get(), render)).text()).toBe('new')
  })

  it.each([
    ['null', () => null, false],
    ['a rejection', () => Promise.reject(new Error('down')), true],
    ['a throw', () => { throw new Error('down') }, true],
    ['an empty string', () => '', true],
    ['undefined', () => undefined as unknown as string, true],
  ])('%s: renders and leaves the cache alone', async (_name, version, isFailure) => {
    const { edge, match, put, operations } = createSite({ version })
    expect(await isCached(edge, () => get(), () => page())).toBe(false)
    expect(match).not.toHaveBeenCalled()
    expect(put).not.toHaveBeenCalled()
    expect(operations()).toEqual(isFailure ? ['version', 'version'] : [])
  })
})

describe('the key', () => {
  it('is different for every different input', async () => {
    const keys: string[] = []
    const store: EdgeStore = {
      match: async (key) => { keys.push(key.url); return undefined },
      put: async () => {},
    }
    const visit = async (path: string, own: Partial<EdgeCacheOptions> = {}, origin = 'https://www.example.test') => {
      await createSite({ store, ...own }).edge.respond(new Request(origin + path), () => new Response('page'))
    }
    const parts = (value: Record<string, string>) => ({ keyParts: () => value })

    await visit('/')
    await visit('/', {}, 'https://other.example.test')
    await visit('/', {}, 'http://www.example.test')
    await visit('/?')
    await visit('/a')
    await visit('/A')
    await visit('/a/')
    await visit('/a?b')
    await visit('/a%3Fb')
    await visit('/a?b=1&c=2')
    await visit('/a?c=2&b=1')
    await visit('/a?b=1%26c=2')
    await visit('/', { version: () => 'v1deploy', deployId: '-1' })
    await visit('/', { version: () => 'v2' })
    await visit('/', { deployId: 'v1', version: () => 'deploy-1' })
    await visit('/', parts({ tenant: 'a' }))
    await visit('/', parts({ tenant: '' }))
    await visit('/', parts({ language: 'a' }))
    await visit('/', parts({ tenant: 'a', language: 'b' }))
    await visit('/', parts({ tenant: 'b', language: 'a' }))
    await visit('/', parts({ tenant: 'a","language","b' }))
    await visit('/', parts({ tenant: '\ud800' }))
    await visit('/', parts({ tenant: '\ud801' }))
    await visit('/', parts({ tenant: '\ufffd' }))
    await visit('/', parts({ tenant: '\\ud800' }))
    expect(keys).toHaveLength(25)
    expect(new Set(keys).size).toBe(25)
  })

  it('does not depend on the order of the parts or on the fragment', async () => {
    const { edge } = createSite({
      keyParts: (request) => (request.headers.has('x-swap') ? { b: '2', a: '1' } : { a: '1', b: '2' }),
    })
    const render = vi.fn(() => page())
    await edge.respond(get('/#top'), render)
    await edge.respond(get('/', { 'x-swap': '1' }), render)
    expect(render).toHaveBeenCalledTimes(1)
  })

  it('pages that differ in a part are kept apart', async () => {
    const { edge } = createSite({ keyParts: async (request) => ({ tenant: request.headers.get('x-tenant')! }) })
    const visit = async (tenant: string) =>
      (await edge.respond(get('/', { 'x-tenant': tenant }), () => page(`page of ${tenant}`))).text()
    for (const tenant of ['a', 'b', 'a', 'b']) expect(await visit(tenant)).toBe(`page of ${tenant}`)
  })

  it('the URL of a stored key is a page of its own for a visitor', async () => {
    const { edge, match } = createSite()
    await edge.respond(get('/a?b=1'), () => page('the page'))
    const imitation = new Request(match.mock.calls[0]![0].url)
    expect(await (await edge.respond(imitation, () => page('the imitation'))).text()).toBe('the imitation')
    expect(await (await edge.respond(get('/a?b=1'), () => page('a new render'))).text()).toBe('the page')
  })

  it('takes nothing else from the request, so the store does not answer for one visitor', async () => {
    const { edge, match, put } = createSite()
    await edge.respond(get('/', { cookie: 'a=1', 'if-none-match': '"abc"' }), () => page())
    for (const [key] of [...match.mock.calls, ...put.mock.calls]) {
      expect(key.method).toBe('GET')
      expect([...key.headers]).toEqual([])
    }
  })

  it.each([
    ['a throw', () => { throw new Error('no tenant') }],
    ['nothing', () => undefined as unknown as Record<string, string>],
    ['a value that is not a string', () => ({ tenant: undefined as unknown as string })],
  ])('keyParts giving %s: renders and leaves the cache alone', async (_name, keyParts) => {
    const { edge, match, put, operations } = createSite({ keyParts })
    expect(await isCached(edge, () => get(), () => page())).toBe(false)
    expect(match).not.toHaveBeenCalled()
    expect(put).not.toHaveBeenCalled()
    expect(operations()).toEqual(['keyParts', 'keyParts'])
  })
})

describe('what the store returns', () => {
  it('is served only for the key it was stored under', async () => {
    let entry: Response | undefined
    const { edge, failures } = createSite({
      store: { match: async () => entry?.clone(), put: async (_key, response) => { entry = response } },
    })
    const visit = async (path: string) => (await edge.respond(get(path), () => page(`page ${path}`))).text()
    expect(await visit('/?user=1')).toBe('page /?user=1')
    expect(await visit('/?user=2')).toBe('page /?user=2')
    expect(await (await edge.respond(get('/?user=2'), () => page('a new render'))).text()).toBe('page /?user=2')
    expect(failures).toEqual([])
  })

  it('is a miss when this cache did not write it, and its body is released', async () => {
    const cancel = vi.fn()
    const foreign = new Response(new ReadableStream({ cancel }), { headers: { 'cache-control': 'public, max-age=60' } })
    const { edge, failures } = createSite({ store: { match: async () => foreign, put: async () => {} } })
    expect(await (await edge.respond(get(), () => page('rendered'))).text()).toBe('rendered')
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(failures).toEqual([])
  })
})

describe('requests that do not use the cache', () => {
  it.each([
    ['true', () => true, false],
    ['a promise of true', async () => true, false],
    ['nothing', () => undefined as unknown as boolean, false],
    ['a throw', () => { throw new Error('bad cookie') }, true],
    ['a rejection', () => Promise.reject(new Error('bad cookie')), true],
  ])('bypass giving %s', async (_name, bypass, isFailure) => {
    const shared = createSite()
    await shared.edge.respond(get(), () => page('the public page'))
    const version = vi.fn(() => 'v1')
    const { edge, match, put, operations } = createSite({ store: shared.store, version, bypass })
    match.mockClear()
    put.mockClear()
    expect(await (await edge.respond(get(), () => page('for one visitor'))).text()).toBe('for one visitor')
    expect(match).not.toHaveBeenCalled()
    expect(put).not.toHaveBeenCalled()
    expect(version).not.toHaveBeenCalled()
    expect(operations()).toEqual(isFailure ? ['bypass'] : [])
  })

  it.each<[string, RequestInit]>([
    ['HEAD', { method: 'HEAD' }],
    ['POST', { method: 'POST', body: 'a=1' }],
    ['Range', { headers: { range: 'bytes=0-1' } }],
    ['Authorization', { headers: { authorization: 'Bearer example' } }],
  ])('%s goes to render as it is', async (_name, init) => {
    const { edge, match, put } = createSite()
    await edge.respond(get(), () => page('cached'))
    match.mockClear()
    put.mockClear()
    const request = new Request(get(), init)
    const rendered = page('rendered')
    const render = vi.fn((_request: Request) => rendered)
    expect(await edge.respond(request, render)).toBe(rendered)
    expect(render.mock.calls[0]![0]).toBe(request)
    expect(match).not.toHaveBeenCalled()
    expect(put).not.toHaveBeenCalled()
  })

  it('a cache without bypass or deployId is refused', () => {
    const options = { store: createMemoryEdgeStore({ maxEntries: 1 }), version: () => 'v1', deployId: 'd1', bypass: () => false }
    expect(() => createEdgeCache({ ...options, bypass: undefined as never })).toThrow(TypeError)
    expect(() => createEdgeCache({ ...options, deployId: undefined as never })).toThrow(TypeError)
    expect(() => createEdgeCache({ ...options, deployId: '' })).toThrow(TypeError)
  })
})

describe('what is stored', () => {
  it.each([200, 301, 308, 404, 410])('status %d', async (status) => {
    expect(await isCached(createSite().edge, () => get(), () => page('page', {}, status))).toBe(true)
  })

  it.each([201, 203, 206, 302, 303, 307, 400, 401, 403, 429, 500, 503])('not status %d', async (status) => {
    const { edge, put } = createSite()
    expect(await isCached(edge, () => get(), () => page('page', {}, status))).toBe(false)
    expect(put).not.toHaveBeenCalled()
  })

  it.each<Record<string, string>>([
    { 'cloudflare-cdn-cache-control': '' },
    { 'cloudflare-cdn-cache-control': 'max-age=0' },
    { 'cache-control': 'private' },
    { 'cache-control': 'no-store' },
    { 'cache-control': 'no-cache' },
    { 'set-cookie': 'a=1' },
    { vary: '*' },
    { vary: 'Cookie' },
    { vary: 'Accept-Encoding, Accept-Language' },
    { 'content-encoding': 'gzip' },
  ])('not a page with %j', async (headers) => {
    const { edge, put } = createSite()
    expect(await isCached(edge, () => get(), () => page('page', headers))).toBe(false)
    expect(put).not.toHaveBeenCalled()
  })

  it('not a page that says nothing about sharing', async () => {
    expect(await isCached(createSite().edge, () => get(), () => new Response('page'))).toBe(false)
  })

  it('the stored copy shows the store only its own Cache-Control, and packs the rest in plain ASCII', async () => {
    const { edge, put } = createSite()
    await edge.respond(get(), () => page('page', { etag: '"abc"', vary: 'accept-encoding', 'x-title': 'caf\u00e9' }, 404))
    const stored = put.mock.calls[0]![1]
    expect(stored.status).toBe(200)
    expect(stored.headers.get('cache-control')).toBe('s-maxage=600')
    expect(stored.headers.get(internalHeaderOf(put))).toMatch(/^[ -~]+$/)
  })
})

describe('the internal header', () => {
  it('never reaches a visitor, also when render sends one', async () => {
    const probe = createSite()
    await probe.edge.respond(get(), () => page())
    const name = internalHeaderOf(probe.put)
    const render = () => page('page', { [name]: 'from render', 'x-page': 'yes' })

    const { edge } = createSite()
    const bypassed = createSite({ bypass: () => true })
    const answers = [
      await edge.respond(get(), render),
      await edge.respond(get(), () => { throw new Error('expected a hit') }),
      await edge.respond(new Request(get(), { method: 'POST' }), render),
      await bypassed.edge.respond(get(), render),
    ]
    for (const answer of answers) {
      expect(answer.headers.has(name)).toBe(false)
      expect(answer.headers.get('x-page')).toBe('yes')
      expect(await answer.text()).toBe('page')
    }
  })

  it('has no effect on a request', async () => {
    const { edge, put } = createSite()
    await edge.respond(get(), () => page('the page'))
    const stored = put.mock.calls[0]![1]
    const name = internalHeaderOf(put)
    const imitation = get('/other', { [name]: stored.headers.get(name)! })
    const render = vi.fn((request: Request) => page(request.headers.get(name) === null ? 'removed' : 'other page'))
    expect(await (await edge.respond(imitation, render)).text()).toBe('other page')
    expect(await (await edge.respond(get('/other'), render)).text()).toBe('other page')
    expect(render).toHaveBeenCalledTimes(1)
  })
})

describe('failures', () => {
  const broken = (operation: 'match' | 'put', error: unknown): EdgeStore => ({
    match: async () => { if (operation === 'match') throw error; return undefined },
    put: async () => { if (operation === 'put') throw error },
  })

  it('a failing match is a miss', async () => {
    const error = new Error('match failed')
    const { edge, put, failures } = createSite({ store: broken('match', error) })
    expect(await (await edge.respond(get('/a?b=1'), () => page())).text()).toBe('page')
    expect(put).toHaveBeenCalledTimes(1)
    expect(failures).toEqual([{ operation: 'match', url: 'https://www.example.test/a?b=1', error }])
  })

  it('a failing put does not change the answer', async () => {
    const error = new Error('put failed')
    const { edge, failures } = createSite({ store: broken('put', error) })
    expect(await (await edge.respond(get(), () => page())).text()).toBe('page')
    expect(failures).toEqual([{ operation: 'put', url: 'https://www.example.test/', error }])
  })

  it.each<[string, EdgeCacheOptions['onFailure']]>([
    ['throws', () => { throw new Error('logger down') }],
    ['rejects', () => Promise.reject(new Error('logger down')) as unknown as undefined],
    ['never settles', () => new Promise<never>(() => {}) as unknown as undefined],
    ['is missing', undefined],
  ])('an onFailure that %s changes nothing', async (_name, onFailure) => {
    for (const operation of ['match', 'put'] as const) {
      const { edge } = createSite({ store: broken(operation, new Error('down')), onFailure })
      expect(await (await edge.respond(get(), () => page())).text()).toBe('page')
    }
  })

  it.each([
    ['rejects', () => Promise.reject(new Error('render failed'))],
    ['throws', () => { throw new Error('render failed') }],
  ])('a render that %s: its own error, and nothing is stored', async (_name, render) => {
    const { edge, put, failures } = createSite()
    await expect(edge.respond(get(), render)).rejects.toThrow('render failed')
    expect(put).not.toHaveBeenCalled()
    expect(failures).toEqual([])
  })

  it('a page whose body was already read is answered and not stored', async () => {
    const { edge, put, operations } = createSite()
    const used = page()
    await used.text()
    expect(await edge.respond(get(), () => used)).toBe(used)
    expect(put).not.toHaveBeenCalled()
    expect(operations()).toEqual(['body'])
  })
})

describe('the store write', () => {
  it('without background, respond waits for it', async () => {
    const steps: string[] = []
    const { edge } = createSite({
      store: {
        match: async () => undefined,
        put: async () => { await Promise.resolve(); steps.push('stored') },
      },
    })
    await edge.respond(get(), () => page())
    steps.push('answered')
    expect(steps).toEqual(['stored', 'answered'])
  })

  it('with background, the visitor reads while the page is still being rendered', async () => {
    const writes: Promise<void>[] = []
    const { edge } = createSite({ background: (write) => { writes.push(write) } })
    const source = createSource()
    const answer = await edge.respond(get(), () => page(source.body))
    const reader = answer.body!.pipeThrough(new TextDecoderStream()).getReader()
    source.send('first ')
    expect((await reader.read()).value).toBe('first ')
    source.send('second')
    source.end()
    expect((await reader.read()).value).toBe('second')
    await Promise.all(writes)
    const hit = await edge.respond(get(), () => { throw new Error('expected a hit') })
    expect(await hit.text()).toBe('first second')
  })

  it('with background, a failing put is reported and its promise does not reject', async () => {
    const writes: Promise<void>[] = []
    const { edge, operations } = createSite({
      background: (write) => { writes.push(write) },
      store: { match: async () => undefined, put: async () => { throw new Error('put failed') } },
    })
    await edge.respond(get(), () => page())
    await expect(Promise.all(writes)).resolves.toEqual([undefined])
    expect(operations()).toEqual(['put'])
  })

  it('a background that throws is reported, and the page is still answered and stored', async () => {
    const { edge, put, operations } = createSite({ background: () => { throw new Error('no context') } })
    expect(await (await edge.respond(get(), () => page())).text()).toBe('page')
    await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    expect(operations()).toEqual(['background'])
  })

  it.each(['with', 'without'])('%s background, a body that fails midway is never stored', async (mode) => {
    const writes: Promise<void>[] = []
    const background = mode === 'with' ? (write: Promise<void>) => { writes.push(write) } : undefined
    const { edge, put, operations } = createSite({ background })
    const source = createSource()
    const answering = edge.respond(get(), () => page(source.body))
    source.send('half a ')
    source.fail(new Error('database gone'))
    await expect((await answering).text()).rejects.toThrow('database gone')
    await Promise.all(writes)
    expect(put).not.toHaveBeenCalled()
    expect(operations()).toEqual(['body'])
    expect(await (await edge.respond(get(), () => page('whole'))).text()).toBe('whole')
  })

  it('a visitor who leaves early does not cut the stored page short', async () => {
    const writes: Promise<void>[] = []
    const { edge } = createSite({ background: (write) => { writes.push(write) } })
    const source = createSource()
    const answer = await edge.respond(get(), () => page(source.body))
    source.send('first ')
    void answer.body!.cancel()
    source.send('second')
    source.end()
    await Promise.all(writes)
    const hit = await edge.respond(get(), () => { throw new Error('expected a hit') })
    expect(await hit.text()).toBe('first second')
  })
})
