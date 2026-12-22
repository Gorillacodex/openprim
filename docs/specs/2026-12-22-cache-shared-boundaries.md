# One refresh shared by many instances

`@openprim/cache/shared` is a read-through cache in which all instances on the same backend and lock share one refresh of a key, and an old value can be served while it is refreshed.

## Why

`createCache().getOrSet` joins concurrent callers in one process. When an entry expires, each of N instances still calls the upstream once, all at the same moment, and every caller waits. For an expensive or rate-limited read that burst is the problem. Sharing one refresh needs mutual exclusion between instances, which `CacheBackend` (get, set, delete) cannot express, so it is a separate port. `CacheBackend` and `createCache` are unchanged.

## The lock port

`RefreshLock` has `acquire(key, token, ttlMs)` and `release(key, token)`. An adapter keeps three promises: `acquire` is atomic, a lock always expires, and `release` is a compare-and-delete on the token. Each acquisition uses a new random token.

- `createRedisRefreshLock(client)` in `@openprim/cache/redis`: `SET key token PX ttl NX` and a Lua script. It locks on one primary; a failover can lose the lock, which costs one more load.
- `createMemoryRefreshLock()` in `@openprim/cache/memory`: one process, for tests and development.
- None for Cloudflare KV. KV has no atomic conditional write and is eventually consistent, so two instances can both read "free" and both write. KV can hold the values.

`@openprim/cache/shared` imports no adapter and no SDK; `tools/bundle-check.mjs` checks it.

## A read

`getOrRefresh(key, loader, { freshSeconds, staleSeconds, lockTtlMs, waitMs })`. All four are required whole numbers up to 2^31 - 1, `freshSeconds` and `lockTtlMs` at least 1; anything else is a `RangeError` before any read. They are the host's policy, so there are no defaults.

| Entry | Result |
| --- | --- |
| Age under `freshSeconds` | The value; no lock call |
| Age under `freshSeconds + staleSeconds` | The old value at once; a background refresh, at most one per process, tries the lock |
| Missing, older or unreadable | Take the lock and load, or wait for its holder |

- After it takes the lock an instance reads the entry again. The previous holder may have stored a value between the first read and the lock, and loading again would break the "one load" promise. The holder stores before it releases for the same reason.
- A waiting instance pauses 50 ms, then twice as long each time, reads the entry after each pause and tries the lock again. One waiting instance therefore replaces a holder that failed or died. After `waitMs`, measured by the clock and by the sum of the pauses, whichever ends first, it loads without the lock and stores the result.
- Concurrent callers in one process share the whole read, with the first caller's loader and policy. A shared read stops accepting callers after `lockTtlMs + waitMs`, and a background refresh after `lockTtlMs`, so a loader that never settles does not block its process for good.

## Failures

| What fails | The caller gets | `onFailure` operation |
| --- | --- | --- |
| Loader, nothing to serve | Its error; the lock is released | none |
| Loader, in the background | The old value, which stays stored | `refresh` |
| Backend read | A load at once, without the lock or a wait | `read` |
| Backend write or delete, or a value JSON cannot hold | The loaded value | `write` |
| Lock acquire | A load without the lock (in the background when an old value was served) | `acquire` |
| Lock release | The value; the lock expires by itself | `release` |
| The `background` hook throws | The old value; the refresh runs on | `background` |

The hook receives `{ operation, key, error }` with the original error. Errors of the hook itself, thrown or rejected, are ignored. No background failure becomes an unhandled rejection. A failure means a rejected call: this module sets no timeouts, so clients must be configured to fail fast.

## Background work

`background` receives a promise that covers the whole refresh, up to the release of the lock, and never rejects. It is for runtimes that stop work after the response (`ctx.waitUntil` on Workers, where the cache is created per request). Without it the refresh runs detached, which is right in a long-lived process. On a runtime that cuts it off, the lock stays until `lockTtlMs` and callers get the old value until it is too old.

## Stored entries

A value is stored as `{ version: 1, refreshedAt, value }` under `openprim:shared:<namespace>:<key>`, the lock under `openprim:shared-lock:<namespace>:<key>`. Another version, a missing field or invalid JSON is a miss, never an error. So a `getOrSet` value is not served as an entry, and `getOrSet` does not meet an entry under its own keys.

- `refreshedAt` is the end of the load, so a load that takes longer than `freshSeconds` still produces a value the others can use. The value may be older than its age by the time the load took. A time in the future (a writer whose clock is ahead) counts as fresh; the backend's TTL bounds it.
- The TTL is `freshSeconds + staleSeconds`, in whole seconds. Cloudflare KV refuses less than 60; that is reported as `write` and not raised silently.
- A loader's `undefined` is returned but not stored, and removes the entry, as `createCache`'s `set` does. Waiting instances then load one after another. `null` is a value.

## Limits

- "One load" holds while the loader ends within `lockTtlMs`, waiting callers find the value within `waitMs`, and the backend shows a write to every instance at once. Otherwise there are more loads, and the last to finish decides the stored value.
- A failed refresh has no back-off: the next read of a stale value tries again, one instance at a time.
- Not included: deleting one entry (changing the namespace leaves all of them behind), a lint rule against per-instance caching, and adapters for other lock stores.
