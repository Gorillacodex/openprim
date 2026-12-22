---
"@openprim/cache": minor
---

Add `@openprim/cache/local`: `createLocalCache({ maxEntries, ttlMs, isFailure, now })`, a bounded, typed cache of values inside one process. `read(key, load, { ttlMs })` serves a fresh value or loads one; `peek`, `set`, `delete`, `clear` and `size` complete it. Age counts from the start of the load, a failed load is never stored, and after `delete`, `clear` or `set` a load that started earlier no longer stores its outdated answer. At the limit expired values go first, then the least recently used one. Concurrent reads of one key each load, so no request waits for a load that another request started.
