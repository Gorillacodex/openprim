---
"@openprim/cache": minor
---

Add `@openprim/cache/shared`: `createSharedCache({ backend, lock })` with `getOrRefresh(key, loader, { freshSeconds, staleSeconds, lockTtlMs, waitMs })`, a read-through cache in which all server instances share one refresh of a key. A stale value is returned at once while one instance refreshes it in the background (`background` takes `ctx.waitUntil` on Workers). With nothing to serve, one instance loads and the others wait up to `waitMs` for its value, then load by themselves. If the lock or the backend fails, the call loads instead and `onFailure` receives the error. The lock is a new port, `RefreshLock`, with `createRedisRefreshLock` in `@openprim/cache/redis` and `createMemoryRefreshLock` in `@openprim/cache/memory`. `createCache` and `CacheBackend` are unchanged.
