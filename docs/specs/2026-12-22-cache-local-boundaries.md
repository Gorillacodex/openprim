# A bounded cache inside one process

`@openprim/cache/local` keeps values in the memory of one process or isolate, with a limit, an expiry and no failures.

## Why

A value that every request asks for is either fetched each time or kept in a hand-written `Map` at module scope. Such a map tends to grow without a limit, to never expire, to remember an error, and to store an outdated answer when a load ends after the value was invalidated. The two helpers that exist do not fit: `createCache(createMemoryBackend())` keeps JSON strings behind an async interface without a limit, and `memoize` has no expiry and keeps a rejected promise.

## Interface

`createLocalCache<Value>({ maxEntries, ttlMs, isFailure?, now? })`. `maxEntries` and `ttlMs` are the host's policy, required, positive safe integers.

| Method | Result |
| --- | --- |
| `read(key, load, { ttlMs? })` | The fresh value, or the answer of `load` |
| `peek(key)` | The fresh value, or `undefined` |
| `set(key, value, { ttlMs? })` | Stores a value the caller has now; `undefined` deletes the key |
| `delete(key)`, `clear()` | Remove values |
| `size()` | The number of fresh values |

An invalid number, or an entry `ttlMs` above the cache's own, is a `RangeError`, before anything is served, loaded or stored. There is no other error of this module: what `load` or `isFailure` throws reaches the caller as it is.

## Age

- Age counts from the start of the load, because the answer can be that old. For `set` it counts from the call. `set` takes no earlier time: it could not know whether the key was invalidated since then. A value that has to be loaded belongs in `read`.
- Reading renews the recency of a value, not its age.
- An entry `ttlMs` shortens two things: how long the answer is kept, and how old a value this `read` accepts. A value too old for one caller stays for the others.
- When the clock is behind an earlier reading, no age is known any more. The cache is emptied, and running loads do not store. Where each request reads its own clock, a small difference between two of them can do this too; it costs loads and never serves an outdated value. A step back between two calls that ends after the first of them cannot be seen in wall-clock time; a host for which that matters passes a clock that never steps back.

## What a load may store

Every load gets a number when it starts. Numbers and not times decide the order, because two loads can start in the same millisecond, and some runtimes stop the clock while code runs.

- An answer never replaces a held one whose load started later. When the later one is not held (pushed out, dropped after it expired, `undefined`, or too old when it arrived), the older answer may be stored, and its own age still ends it on time. A record for each of these cases would, under normal traffic, keep a slow load from ever being stored.
- `delete`, `set` and `clear` stop every load that started before them, of the key or of all keys. The caller still gets its answer.
- A failure (a load that throws or rejects, or an answer `isFailure` names) changes nothing. `set` applies `isFailure` too.
- `undefined`, and an answer that is already `ttlMs` old when it arrives, are returned and not stored. A held value from an earlier load is removed, because a newer answer is known.

There is no list of running loads. A load can hang, and on Cloudflare Workers the rest of a request that has ended may never run, so such a list at module scope could grow for ever. Instead each key that was deleted or set has one record with the number of the last load that had started. There are at most `maxEntries` records. Past that, the oldest record is applied to all keys: a load that started before it is not stored, whatever its key. That costs one more load and never lets an outdated answer in.

## The limit

At `maxEntries`, expired values are dropped first, then the least recently used one. Finding the expired ones reads all entries, on each new key in a full cache, so this is meant for hundreds or thousands of values. An expired value that nobody asks for keeps its memory until then or until `size()`.

## Concurrent reads

Each read calls its own `load`. On Cloudflare Workers, I/O objects created in the context of one request handler cannot be accessed from a different request's handler ([documentation](https://developers.cloudflare.com/workers/observability/errors/#cannot-perform-io-on-behalf-of-a-different-request)), and a cache at module scope is where two requests would meet. The cache holds values, never promises. `createCache(backend).getOrSet` joins concurrent callers, for servers where that is fine.

## Limits

- Values are held by reference. A caller that changes one changes it for everybody.
- One cache serves every user of the process. The key is the only separation between them.
- Not included: joining concurrent loads, serving stale values, persistence, and sharing values or invalidations between instances.
