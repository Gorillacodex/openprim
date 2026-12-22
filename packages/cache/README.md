# @openprim/cache

Read-through caching over a backend you choose. A backend stores strings; the caches on top of it handle JSON, expiry and
concurrent loads.

| Import | What it has |
| --- | --- |
| `@openprim/cache` | `createCache(backend)` with `get`, `set`, `del` and `getOrSet`; the `CacheBackend` interface; `namespace` |
| `@openprim/cache/local` | `createLocalCache`: a small, bounded cache of values inside one process, with expiry and without a backend |
| `@openprim/cache/shared` | `createSharedCache`: one refresh shared by many server instances, with stale serving; the `RefreshLock` interface |
| `@openprim/cache/redis` | `createRedisBackend`, `createRedisRefreshLock` (peer: `ioredis`) |
| `@openprim/cache/kv` | `createKvBackend` for Cloudflare KV |
| `@openprim/cache/memory` | `createMemoryBackend`, `createMemoryRefreshLock`, for one process: tests and development |
| `@openprim/cache/health` | `healthCheck(backend)`, a set, get and delete probe |

## Values inside one process

Settings, a feature flag or a key set that every request asks for can stay in memory for a short time. `createLocalCache` has a
limit and an expiry, and it never stores a failure:

```ts
import { createLocalCache } from '@openprim/cache/local'

// Once per process, at module scope.
const settings = createLocalCache<Settings>({
  maxEntries: 500, // then the least recently used value goes first
  ttlMs: 30_000, // the oldest answer that may be served
})

const current = await settings.read(tenantId, () => loadSettings(tenantId))

await saveSettings(tenantId, next)
settings.delete(tenantId) // a load that is running now will not store the old settings
```

`createCache(createMemoryBackend())` instead keeps JSON strings behind an async interface, without a limit. `memoize` in
`@openprim/util/memo` has a limit but no expiry, and it keeps a rejected promise like any other result.

- **Everyone the process serves shares this cache.** A value that belongs to one user or tenant needs that user or tenant in
  its key, or someone else gets it.
- **Values are held by reference.** Callers must not change them. Store plain data, not a `Response`, a stream or a connection.
- **Age counts from the start of the load**, because the answer can be that old. An answer that takes `ttlMs` or longer is not
  stored.
- **`{ ttlMs }` on `read` or `set` can only shorten.** A `read` with it also gets no value older than that. A number above the
  cache's own is a `RangeError`, before anything is served or loaded.
- **Failures are not stored.** The error of a load reaches its caller, and an answer that the `isFailure` option names is
  returned. A value that is still fresh stays.
- **After `delete`, `clear` or `set`, a load that started earlier no longer stores its answer.** This holds in one process:
  other instances serve their own value until it expires.
- **`undefined` is not stored.** Return `null` to cache "nothing there". `peek(key)` returns `undefined` when it has no value.
- **`set` is for a value you have now**, such as one you just wrote. Load the others through `read`, which knows when the load
  started.
- **Concurrent reads of one key each load.** On Cloudflare Workers,
  [I/O objects created in the context of one request handler cannot be accessed from a different request's handler](https://developers.cloudflare.com/workers/observability/errors/#cannot-perform-io-on-behalf-of-a-different-request),
  so no request here waits for a load that another one started. On a server without that rule, `createCache(backend).getOrSet`
  joins concurrent callers.
- **A clock that steps back empties the cache**, because no age is known any more. A step between two calls can go unnoticed.
  Where that matters, pass a clock that never steps back, such as `now: () => performance.now()` in Node.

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
