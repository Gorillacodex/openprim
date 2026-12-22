/// <reference types="@cloudflare/vitest-pool-workers/types" />
// Runs inside workerd (vitest.cloudflare.config.ts), on the runtime's own Cache API, Response and ExecutionContext. The cache
// behind that API is the local one of the test runtime, not Cloudflare's network.
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test'
import { cacheHeaders } from '@openprim/util/http-cache-headers'
import { describe, expect, it, vi } from 'vitest'
import { createEdgeCache, type EdgeCacheFailure, type EdgeStore } from '../edge.js'
import { cloudflareEdge } from './cloudflare.js'

const defaultCache = (caches as unknown as { default: EdgeStore }).default

const headers = {
  'content-type': 'text/html; charset=utf-8',
  etag: '"abc"',
  'last-modified': 'Thu, 01 Jan 2026 00:00:00 GMT',
  'x-title': 'caf\u00e9 "quoted"',
  vary: 'Accept-Encoding',
  ...cacheHeaders({ browser: { maxAge: 0, mustRevalidate: true }, cdn: { maxAge: 600 }, tags: ['route:home'] }),
}
const never = () => { throw new Error('expected a hit') }

/** One request to a Worker: a new context and a new edge cache. Ends when the work after the response has ended. */
async function visit(
  request: Request | string,
  render: () => Response | Promise<Response>,
  { cache = defaultCache, version = 'v1' }: { cache?: EdgeStore; version?: string } = {},
) {
  const failures: EdgeCacheFailure[] = []
  const context = createExecutionContext()
  const edge = createEdgeCache({
    ...cloudflareEdge(cache, context),
    version: () => version,
    deployId: 'deploy-1',
    bypass: () => false,
    onFailure: (failure) => { failures.push(failure) },
  })
  const response = await edge.respond(typeof request === 'string' ? new Request(request) : request, render)
  const body = await response.text().catch((error: unknown) => error)
  await waitOnExecutionContext(context)
  return { response, body, operations: failures.map((failure) => failure.operation) }
}

describe('the edge cache on the Workers Cache API', () => {
  it('stores a page after the response and answers the next visitor with the same status, headers and body', async () => {
    const url = 'https://www.example.test/hit?a=1&b=%20'
    const miss = await visit(url, () => new Response('<p>page</p>', { status: 404, statusText: 'Nothing here', headers }))
    const hit = await visit(url, never)
    for (const { response, body, operations } of [miss, hit]) {
      expect(response.status).toBe(404)
      expect(response.statusText).toBe('Nothing here')
      expect([...response.headers]).toEqual([...new Headers(headers)])
      expect(body).toBe('<p>page</p>')
      expect(operations).toEqual([])
    }
  })

  it('the Cache API itself adds a header, which the first test shows no visitor gets', async () => {
    const key = new Request('https://www.example.test/plain')
    await defaultCache.put(key, new Response('page', { headers: { 'cache-control': 's-maxage=600' } }))
    const match = await defaultCache.match(key)
    expect(await match!.text()).toBe('page')
    expect(match!.headers.has('cf-cache-status')).toBe(true)
  })

  it('a visitor with a validator or their own headers gets the whole page', async () => {
    const url = 'https://www.example.test/conditional'
    await visit(url, () => new Response('page', { headers }))
    const request = new Request(url, { headers: { 'if-none-match': '"abc"', 'if-modified-since': headers['last-modified'] } })
    const hit = await visit(request, never)
    expect(hit.response.status).toBe(200)
    expect(hit.body).toBe('page')
  })

  it('another version, and another cache, do not have the page', async () => {
    const url = 'https://www.example.test/versions'
    await visit(url, () => new Response('one', { headers }))
    expect((await visit(url, () => new Response('two', { headers }), { version: 'v2' })).body).toBe('two')
    const cache = await caches.open('pages')
    expect((await visit(url, () => new Response('named', { headers }), { cache })).body).toBe('named')
    expect((await visit(url, never, { cache })).body).toBe('named')
    expect((await visit(url, never)).body).toBe('one')
  })

  it('stores a redirect whose Location repeats the query string', async () => {
    const url = 'https://www.example.test/old?a=1'
    const location = 'https://www.example.test/new?a=1'
    await visit(url, () => new Response(null, { status: 301, headers: { ...headers, location } }))
    const hit = await visit(url, never)
    expect(hit.response.status).toBe(301)
    expect(hit.response.headers.get('location')).toBe(location)
  })

  it('stores a streamed page whole', async () => {
    const url = 'https://www.example.test/stream'
    const render = () => {
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
      const writer = writable.getWriter()
      void (async () => {
        for (const chunk of ['one ', 'two ', 'three']) await writer.write(new TextEncoder().encode(chunk))
        await writer.close()
      })()
      return new Response(readable, { headers })
    }
    expect((await visit(url, render)).body).toBe('one two three')
    expect((await visit(url, never)).body).toBe('one two three')
  })

  it('never stores a page whose body fails midway', async () => {
    const url = 'https://www.example.test/broken'
    const render = () => {
      let sent = false
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent) controller.error(new Error('database gone'))
          else controller.enqueue(new TextEncoder().encode('half a '))
          sent = true
        },
      })
      return new Response(body, { headers })
    }
    const broken = await visit(url, render)
    expect(broken.body).toBeInstanceOf(Error)
    expect(broken.operations).toEqual(['body'])
    expect((await visit(url, () => new Response('whole', { headers }))).body).toBe('whole')
  })

  it('answers before the write has ended, and hands the write to the context', async () => {
    let store = () => {}
    const put = vi.fn(() => new Promise<void>((resolve) => { store = resolve }))
    const context = createExecutionContext()
    const waitUntil = vi.spyOn(context, 'waitUntil')
    const edge = createEdgeCache({
      ...cloudflareEdge({ match: async () => undefined, put }, context),
      version: () => 'v1',
      deployId: 'deploy-1',
      bypass: () => false,
    })
    const response = await edge.respond(new Request('https://www.example.test/late'), () => new Response('page', { headers }))
    expect(await response.text()).toBe('page')
    expect(waitUntil).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    store()
    await waitOnExecutionContext(context)
  })
})
