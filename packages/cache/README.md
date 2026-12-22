# @openprim/cache

Read-through caching over a backend you choose. A backend stores strings; the caches on top of it handle JSON, expiry and
concurrent loads.

| Import | What it has |
| --- | --- |
| `@openprim/cache` | `createCache(backend)` with `get`, `set`, `del` and `getOrSet`; the `CacheBackend` interface; `namespace` |
| `@openprim/cache/shared` | `createSharedCache`: one refresh shared by many server instances, with stale serving; the `RefreshLock` interface |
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
