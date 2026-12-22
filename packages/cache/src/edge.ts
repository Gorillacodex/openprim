import { sharedMaxAge } from '@openprim/util/http-cache-headers'

/**
 * Where stored pages are kept. The cache builds both arguments itself: `key` is a GET request without headers, and
 * `response` is a 200 with its whole body, one internal header and a `Cache-Control: s-maxage=<seconds>` that says how long
 * the store may keep it.
 */
export interface EdgeStore {
  match(key: Request): Promise<Response | undefined>
  put(key: Request, response: Response): Promise<void>
}

/** What failed: a function of the host, a call to the store, or reading the page's `body` to store it. */
export type EdgeCacheOperation = 'bypass' | 'version' | 'keyParts' | 'match' | 'body' | 'put' | 'background'

/** A failure the visitor does not see, because the page was answered without the cache. */
export interface EdgeCacheFailure {
  operation: EdgeCacheOperation
  /** The URL of the request, with its query string. */
  url: string
  /** The original error. */
  error: unknown
}

export type EdgeKeyParts = Readonly<Record<string, string>>

export interface EdgeCacheOptions {
  store: EdgeStore
  /**
   * The current version of everything the pages show, or `null` when it cannot be told, which leaves the cache alone. It is
   * read before the render, so the render must see content at least as new as this version. Every change must give a value
   * that was never used before: a counter or a random id, not a hash of the content or a coarse timestamp.
   */
  version: (request: Request) => string | null | Promise<string | null>
  /** Identifies the deployed code, so that a new deploy does not serve pages that name the old one's assets. */
  deployId: string
  /**
   * Whether this request must not use the cache: a session cookie, a preview, an admin path. Only `false` lets it; a throw
   * or any other value does not.
   */
  bypass: (request: Request) => boolean | Promise<boolean>
  /** Everything else a page depends on, by name: the tenant, the language, the calendar day. */
  keyParts?: ((request: Request) => EdgeKeyParts | Promise<EdgeKeyParts>) | undefined
  /**
   * Receives each store write as a promise that never rejects, so that the visitor does not wait for it. A runtime that stops
   * work once the response is sent must be told to finish it, usually with its `waitUntil`. Without this hook `respond`
   * answers after the write has ended.
   */
  background?: ((write: Promise<void>) => void) | undefined
  /** Without this hook the failures it would receive are silent. Its own errors are ignored. */
  onFailure?: ((failure: EdgeCacheFailure) => void) | undefined
}

export interface EdgeCache {
  /**
   * The stored page for this request, or the one `render` gives. Rejects only with the error of `render`.
   *
   * `render` receives the request itself. Its response is stored when it opts in with a shared lifetime (see
   * `sharedMaxAge` in `@openprim/util/http-cache-headers`) and nothing in it is for one visitor.
   */
  respond(request: Request, render: (request: Request) => Response | Promise<Response>): Promise<Response>
}

/** Answers that change only when the content does. Not the redirects and errors that depend on the visitor or the moment. */
const STORED_STATUSES = new Set([200, 301, 308, 404, 410])
/** The one header this cache adds to a stored copy. It never leaves this module. */
const PAGE_HEADER = 'x-openprim-edge-page'
const KEY_PARAMETER = 'openprim-edge'

/** What a stored copy says about its page. The copy's own status and headers are for the store. */
interface StoredPage {
  key: string
  status: number
  statusText: string
  headers: [name: string, value: string][]
}

/**
 * Caches whole responses under a key that holds the content version, so a change of the content is a miss and nothing has to
 * be purged. The cache itself keeps nothing between requests, so it may be created once or, when `background` belongs to a
 * request, in each one.
 */
export function createEdgeCache(options: EdgeCacheOptions): EdgeCache {
  const { store, version, deployId, bypass, keyParts, background, onFailure } = options
  if (typeof bypass !== 'function') {
    throw new TypeError('bypass is required: it says which requests must not use the cache')
  }
  if (typeof deployId !== 'string' || deployId === '') throw new TypeError('deployId must be a non-empty string')

  /** Never rejects, also when the hook throws or returns a rejecting promise. */
  async function report(operation: EdgeCacheOperation, { url }: Request, error: unknown): Promise<void> {
    try {
      await onFailure?.({ operation, url, error })
    } catch {
      // There is nowhere left to report a failing report.
    }
  }

  /** The key of the page, or null when this request must not use the cache. */
  async function keyOf(request: Request): Promise<Request | null> {
    if (request.method !== 'GET' || request.headers.has('range') || request.headers.has('authorization')) return null
    let operation: EdgeCacheOperation = 'bypass'
    try {
      if ((await bypass(request)) !== false) return null
      operation = 'version'
      const current = await version(request)
      if (current === null) return null
      if (typeof current !== 'string' || current === '') throw new TypeError('version must be a non-empty string or null')
      operation = 'keyParts'
      const parts = keyParts === undefined ? [] : Object.entries(await keyParts(request))
      if (parts.some(([, value]) => typeof value !== 'string')) throw new TypeError('Every key part must be a string')
      return createKey(request.url, current, deployId, parts)
    } catch (error) {
      void report(operation, request, error)
      return null
    }
  }

  async function lookUp(request: Request, key: Request): Promise<Response | undefined> {
    try {
      const stored = await store.match(key)
      return stored === undefined ? undefined : unseal(stored, key)
    } catch (error) {
      void report('match', request, error)
      return undefined
    }
  }

  /**
   * Stores the page. Everything up to the first `await` runs before the visitor gets the response, so the copy cannot pick up
   * what the host changes in it afterwards. The body is read to its end first: a page that fails midway never reaches the
   * store.
   */
  async function write(request: Request, key: Request, response: Response, maxAge: number): Promise<void> {
    let operation: EdgeCacheOperation = 'body'
    try {
      const headers = seal(response, key, maxAge)
      const body = await response.clone().arrayBuffer()
      operation = 'put'
      await store.put(key, new Response(body, { headers }))
    } catch (error) {
      void report(operation, request, error)
    }
  }

  return {
    async respond(request, render) {
      const key = await keyOf(request)
      const hit = key === null ? undefined : await lookUp(request, key)
      if (hit !== undefined) return hit

      const response = withoutPageHeader(await render(request))
      const maxAge = storableSeconds(response)
      if (key === null || maxAge === null) return response

      const written = write(request, key, response, maxAge)
      if (background === undefined) {
        await written
        return response
      }
      try {
        background(written)
      } catch (error) {
        void report('background', request, error)
      }
      return response
    },
  }
}

/**
 * The page's own address with one query parameter that holds every input as encoded JSON. JSON keeps the inputs apart
 * whatever characters they contain. The full URL is one of them, so the address of a key is never the key of a request for
 * that address.
 */
function createKey(url: string, version: string, deployId: string, parts: [string, string][]): Request {
  const page = new URL(url)
  page.hash = ''
  const sorted = parts.sort(([a], [b]) => (a < b ? -1 : 1))
  const inputs = JSON.stringify([page.href, version, deployId, sorted])
  return new Request(`${page.origin}${page.pathname}?${KEY_PARAMETER}=${encodeURIComponent(inputs)}`)
}

/** How long the page may be stored, or null when it must not be. */
function storableSeconds({ status, headers }: Response): number | null {
  if (!STORED_STATUSES.has(status) || headers.has('set-cookie')) return null
  // The key covers no request header. An unencoded body suits every Accept-Encoding, an encoded one does not.
  if (headers.has('content-encoding')) return null
  const vary = (headers.get('vary') ?? '').split(',').map((name) => name.trim().toLowerCase())
  if (vary.some((name) => name !== '' && name !== 'accept-encoding')) return null
  return sharedMaxAge(headers)
}

/** The headers of the stored copy. The page's own ones are packed into one, where the store does not act on them. */
function seal({ status, statusText, headers }: Response, key: Request, maxAge: number): Record<string, string> {
  const page: StoredPage = { key: key.url, status, statusText, headers: [...headers] }
  const ascii = JSON.stringify(page).replace(/[^ -~]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
  return { 'cache-control': `s-maxage=${maxAge}`, [PAGE_HEADER]: ascii }
}

/**
 * The page in a stored copy, or undefined when the copy is not one of this cache or was stored under another key. A store may
 * be shared with other code, or may treat two keys as one, for example when it is set to ignore query strings.
 */
function unseal(stored: Response, key: Request): Response | undefined {
  const sealed = stored.headers.get(PAGE_HEADER)
  const page = sealed === null ? null : (JSON.parse(sealed) as StoredPage)
  if (page?.key !== key.url) {
    void stored.body?.cancel().catch(() => {})
    return undefined
  }
  const { status, statusText, headers } = page
  return new Response(stored.body, { status, statusText, headers })
}

function withoutPageHeader(response: Response): Response {
  if (!response.headers.has(PAGE_HEADER)) return response
  const clean = new Response(response.body, response)
  clean.headers.delete(PAGE_HEADER)
  return clean
}
