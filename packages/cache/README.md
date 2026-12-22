# @openprim/cache

Read-through caching over a backend you choose. A backend stores strings; the caches on top of it handle JSON, expiry and
concurrent loads.

| Import | What it has |
| --- | --- |
| `@openprim/cache` | `createCache(backend)` with `get`, `set`, `del` and `getOrSet`; the `CacheBackend` interface; `namespace` |
| `@openprim/cache/shared` | `createSharedCache`: one refresh shared by many server instances, with stale serving; the `RefreshLock` interface |
| `@openprim/cache/edge` | `createEdgeCache`: whole pages under a key that holds the content version; stores in `/edge/cloudflare` (Workers Cache API) and `/edge/memory` |
| `@openprim/cache/redis` | `createRedisBackend`, `createRedisRefreshLock` (peer: `ioredis`) |
| `@openprim/cache/kv` | `createKvBackend` for Cloudflare KV |
| `@openprim/cache/memory` | `createMemoryBackend`, `createMemoryRefreshLock`, for one process: tests and development |
| `@openprim/cache/health` | `healthCheck(backend)`, a set, get and delete probe |

## One refresh for many instances

`getOrSet` joins concurrent callers inside one process. With N server instances, an expired entry still means N calls
upstream. `createSharedCache` adds a lock that all instances share, so one of them loads and the others use its value:

```ts
import { createSharedCache } from '@openprim/cache/shared'
import { createRedisBackend, createRedisRefreshLock } from '@openprim/cache/redis'

const cache = createSharedCache({
  backend: createRedisBackend(redis),
  lock: createRedisRefreshLock(redis),
  namespace: 'reports:v1',
  onFailure: ({ operation, key, error }) => logger.warn({ operation, key, error }, 'shared cache'),
})

const report = await cache.getOrRefresh('monthly', () => buildReport(), {
  freshSeconds: 60, // served as it is
  staleSeconds: 600, // then served for this much longer while one instance refreshes it
  lockTtlMs: 30_000, // above the longest normal run of the loader
  waitMs: 5_000, // with nothing to serve, wait this long for another instance's value
})
```

| Stored value | What a caller gets |
| --- | --- |
| Younger than `freshSeconds` | The value |
| Older, by less than `staleSeconds` | The old value at once; one instance refreshes it in the background |
| Missing, older than that, or not readable | The instance with the lock loads. The others wait up to `waitMs` for its value, then load by themselves |

The lock saves work and is not needed for a correct answer. When the lock or the backend fails, the call loads instead, and
`onFailure` receives the error. A loader that throws frees the lock and rejects its callers; in the background, the old value
stays, `onFailure` receives the error, and the next read tries again.

- **All four policy numbers are required**, as whole numbers. Age counts from the end of the load, as a TTL does. Instances
  compare it with their own clocks, so keep the clocks in sync.
- **Use the same loader and policy for a key everywhere.** Concurrent callers in one process get the result of the first one's.
- **Set `lockTtlMs` above the loader's longest normal run.** When a holder outlives its lock, a second instance loads too,
  and the last one to finish decides the stored value.
- **Values go through JSON.** The caller whose loader ran gets the loader's own value, the others the parsed copy. `undefined`
  is not stored and removes the entry, so every instance asks again; return `null` to cache "nothing there".
- **The backend's TTL is `freshSeconds + staleSeconds`.** Entries have their own key prefix and format, so they never mix with
  `getOrSet` values under the same key.
- **"Fails" means the call rejects.** There is no timeout around the backend, the lock or the loader. An ioredis client queues
  commands while it reconnects, so set `commandTimeout` or a low `maxRetriesPerRequest` to fail fast.

### Cloudflare Workers

Work that is still running after the response is cut off, so pass `waitUntil`. It belongs to one request, so create the cache
in the request; the shared lock does the work across requests:

```ts
const cache = createSharedCache({ backend, lock, background: (refresh) => ctx.waitUntil(refresh) })
```

Without `background` the refresh just keeps running, which is right for a long-lived process such as a Node server.

There is no lock for Cloudflare KV. KV has no atomic conditional write, and a write can take 60 seconds or more to be seen in
other locations, so two instances would both believe they hold the lock. Use Redis, or implement `RefreshLock` on a strongly
consistent store such as a Durable Object.

KV can still be the value backend, with two limits. It refuses a TTL under 60 seconds, so `freshSeconds + staleSeconds` must be
at least 60: a lower sum is not raised for you, every write fails and nothing is cached, which only `onFailure` shows. And
other locations see a new value late: while a location still sees the old entry, or none, its instances can take the free lock
and load again. Expect about one load per location, possibly more, instead of one for all.

### Your own lock

```ts
interface RefreshLock {
  acquire(key: string, token: string, ttlMs: number): Promise<boolean>
  release(key: string, token: string): Promise<void>
}
```

`acquire` must be atomic, the lock must always expire after `ttlMs`, and `release` must remove it only while it still holds
`token`, in one step. Otherwise a slow holder could free the lock of the next one.

## Whole pages at the edge

A public page that is rendered for every visitor costs a render and its database reads each time. `createEdgeCache` keeps the
finished response. Its key holds the version of the content, so after a change the next visitor gets a new render and nothing
has to be purged. On Cloudflare Workers:

```ts
import { createEdgeCache } from '@openprim/cache/edge'
import { cloudflareEdge } from '@openprim/cache/edge/cloudflare'

export default {
  async fetch(request, env, ctx) {
    const edge = createEdgeCache({
      ...cloudflareEdge(caches.default, ctx), // the store, and waitUntil for the write
      version: () => readContentVersion(env), // null when it cannot be told
      deployId: env.CF_VERSION_METADATA.id, // the version metadata binding
      bypass: (request) => hasSession(request) || isPreview(request) || isAdminPath(request),
      keyParts: (request) => ({ tenant: tenantOf(request), day: today() }),
      onFailure: ({ operation, url, error }) => console.error('edge cache', operation, url, error),
    })
    return edge.respond(request, () => renderPage(request, env))
  },
}
```

A page is stored only when it says that it may be shared, and for as long as it says. There is no other lifetime to set:

```ts
import { cacheHeaders } from '@openprim/util/http-cache-headers'

return new Response(html, {
  headers: { 'content-type': 'text/html; charset=utf-8', ...cacheHeaders({ cdn: { maxAge: 3600 } }) },
})
```

`s-maxage`, or `public` with `max-age`, in `Cache-Control` works too.

| Never stored | Why |
| --- | --- |
| No shared lifetime, or `private`, `no-store` or `no-cache` in `Cache-Control` or a CDN header | The page did not opt in, or refuses |
| A status other than 200, 301, 308, 404 or 410 | The others depend on the visitor or the moment |
| `Set-Cookie` | It belongs to one visitor |
| `Vary` with anything but `Accept-Encoding`, or any `Content-Encoding` | The key covers no request header |
| A body that ends in an error | It is not the whole page |

HEAD and every other method, `Range` requests and requests with `Authorization` go straight to `render`.

What the host must get right:

- **`bypass` must catch every request whose page is for one visitor.** Only an answer of `false` lets a request use the cache; a
  throw does not.
- **`keyParts` must name everything else the page depends on** and that is not in the URL: tenant, language, calendar day. For a
  page negotiated by a header, put the negotiated value here, leave that name out of the `Vary` of the rendered response, and
  add it to a copy of the answer of `respond`, for the caches after this one.
- **Every change must give a `version` that was never used before**, such as a counter or a random id. A page whose content
  changed during its render is stored under the old version. A hash of the content brings that version back when the change is
  undone, and a coarse timestamp gives two changes the same one, and then that page is served.
- **`render` must see content at least as new as `version`.** The version is read first, so content that changes during a render
  is stored under the old version. But if the render reads a replica that is behind the version, the old content is stored
  under the new version, and stays for its whole lifetime.
- **A page with a value made for one response must not opt in**, for example a CSP nonce or a CSRF token.
- **No other shared cache may keep these pages in front of this one.** Visitors get the page's own headers, CDN header included,
  so such a cache would store the page too, without the version and without asking `bypass`. Browsers do not know the version
  either: `cacheHeaders` with only a `cdn` block makes them ask every time.

When `match` fails the page is rendered, and when `put` fails the answer does not change. `onFailure` receives both, and also a
throw of `bypass`, `version` or `keyParts`. The calls have no timeout.

`background` receives the store write, so the visitor reads the page while it is still being rendered. Without it `respond`
waits for the whole page and its write, which is right on every runtime but slower for the visitor who gets the miss. In both
cases the copy is held in memory until the page is complete, so this is for pages and not for large downloads.

Every miss renders: visitors who miss at the same time do not wait for one render. A hit answers with the whole page also when
the visitor sent `If-None-Match`.

### On Cloudflare

- Entries belong to one data centre and are not replicated: each data centre renders its own copy. Tiered caching does not
  apply.
- `put` resolves whether or not the page was stored, for example when it is too large. `onFailure` cannot see that.
- Cloudflare documents working cache operations for Workers on custom domains and for Pages functions, and none in the
  dashboard editor and the Playground. It does not say so for `workers.dev` addresses: check before you rely on one.
- Do not switch on [Workers Caching](https://developers.cloudflare.com/workers/cache/) for the same entrypoint. It answers
  before the Worker runs, from the same headers, so it knows neither the version nor `bypass`.
- Purging by tag does not reach these entries: the store sees only the lifetime. Change the version instead.

### Other stores

`createMemoryEdgeStore({ maxEntries, now })` from `@openprim/cache/edge/memory` keeps pages in one process, for tests and
development. It bounds their number, not their size. For another provider implement `EdgeStore`:

```ts
interface EdgeStore {
  match(key: Request): Promise<Response | undefined>
  put(key: Request, response: Response): Promise<void>
}
```

`put` gets a complete response whose `Cache-Control: s-maxage` says how long it may be kept. `match` must return its headers and
body unchanged; added headers are ignored. An entry is served only for the exact key it was stored under, so a store that
mixes up two keys causes a miss and not a wrong page.
