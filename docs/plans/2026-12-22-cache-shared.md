# Shared cache verification

1. With fake clocks and several caches over one memory backend and one memory lock: a cold key and an expired key each make exactly one loader call; an instance that gets the lock after the value was stored uses it, in the foreground and in the background; concurrent callers in one process share one read even when the lock always says yes; namespaces do not share values or locks.
2. Ages: fresh values touch neither the lock nor the loader; stale values return with no time passing while one instance refreshes, also when the lock service never answers; past both windows the value is loaded again, even on a backend that ignores the TTL; age counts from the end of the load; a timestamp in the future is served.
3. Waiting: a dead holder is replaced by one instance when its lock expires; a late release does not free the next holder's lock; the wait ends at `waitMs`, with slow reads and with a clock that stands still; `waitMs: 0` loads at once; a hung load or background refresh is replaced in its own process.
4. Failures: every row of the failure table in the boundary spec, with the reported operation; a hook that throws, rejects or is missing causes no unhandled rejection.
5. Entries: each corrupt or unknown envelope is a miss and is replaced; `createCache` values on the same key stay separate; `null`, `false`, `0` and `''` are stored; `undefined` is not and removes the old value; the TTL is fresh plus stale; invalid policies are a `RangeError` before any read.
6. Adapters: the memory lock's exclusion, expiry and token check; the exact Redis commands and script arguments against a fake client, as `src/redis.test.ts` does for the backend.
7. Remove the second read, the token check, the release and the other guards one at a time: a test fails for each.
8. Run the `@openprim/cache` build, typecheck and tests, and the new block of `tools/bundle-check.mjs`.
