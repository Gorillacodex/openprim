# Answers derived ahead of time

`@openprim/cache/snapshot` keeps derived values that a reader gets with one read. A later snapshot replaces an earlier one, never the reverse.

## Why

A page that needs several queries is slow for the first visitor after a TTL expires. Deriving the view when its source changes, and keeping it, moves that work away from the reader. It also creates a race. Two changes close together start two derivations of the same view, and the one that read the older data can finish last. With a plain `set` it then overwrites the newer result, and with no expiry the old view would stay.

## The order

A snapshot is `{ at, value }`. `at` says when the source was read and orders the snapshots of one name.

- `refresh` takes `at` before `derive` starts. A snapshot therefore includes every change that was committed before its `at`, by the same clock. A time taken after `derive` would let slow, old data look new.
- A stored snapshot is replaced unless its `at` is later. An equal `at` replaces, so repeating a refresh with the same commit number works.
- The clock is `now`, default `Date.now`. The caller can pass `at` instead, for several writers whose clocks differ and a source with a number that grows in commit order. That number is read before the data or in the same database snapshot.

## The store port

`SnapshotStore` has `keep(entries)` and `read(names)`. An entry is `{ name, at, value }`.

- `keep` applies the ordering rule itself, as one atomic operation for the whole call, and resolves to the names it kept. The port has no `get` and `put`: a caller that compares and then writes can lose to another writer between the two.
- `read` resolves to the stored entries in any order, as one consistent view, and leaves out names that were never kept.
- `value` is JSON text, as in `CacheBackend`. A store needs only a string and a number, all stores give a reader the same value, and the entry type passes the type checks of Workers RPC. A field of type `unknown` does not: the stub's method would have the result type `never`, and any wrong implementation would then be accepted.

The core imports no store and names no provider.

## Calls

| Call | Result |
| --- | --- |
| `read(name)` | `{ at, value }` of any age, or `undefined` when none was kept |
| `readMany(names)` | An object of the stored ones, from one `store.read` |
| `refresh(name, derive, { at? })` | `{ at, value, kept }`; `kept` is false when a later snapshot stays |
| `refreshMany(names, derive, { at? })` | The same for each name, from one `derive` and one `store.keep` |

`refresh` returns the value after its trip through JSON, so the first caller sees what later readers see.

## Failures

In every row the last snapshots stay.

| What happens | The caller gets |
| --- | --- |
| `derive` throws | Its error |
| `derive` returns `undefined`, a function, a symbol, a bigint or a cycle | `TypeError`. `null` is a value |
| `derive` for several names omits one, returns `undefined` for one, or returns a name that was not listed | `TypeError`; none of the names is kept. Keeping the rest would leave one old view in place unnoticed |
| An empty name or one that is not a string, a name twice in one refresh, or an `at` that is not a finite number | `TypeError`, before `derive` runs |
| The store fails | Its error |

The stores check names, `at` and the value type again, because they can be called directly. A stored `NaN` could never be replaced.

## Durable Object store

`createDurableObjectSnapshotStore(storage)` runs inside the object on `ctx.storage`. Each call is one `storage.transaction()`, with `get` and `put` inside it.

- [The storage API](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/) takes at most 128 keys in one `get` or `put`. A larger call is split into groups inside the same transaction, so it stays atomic, and an error in a later group undoes the earlier ones.
- An object's input gate keeps other requests out while it waits for storage, but not a second call started by the same request. The transaction does both.
- The key-value API and `transaction()` are documented for SQLite-backed and key-value-backed objects, so one implementation serves both.
- A key is `openprim:snapshot:` and the name. No other key is read or written.
- The size limit is the storage's own: 8 MB for key and value on SQLite, 128 KiB for a value on key-value storage ([limits](https://developers.cloudflare.com/durable-objects/platform/limits/)). A value over it fails the call, and nothing of the call is kept.
- An object whose RPC methods are `keep` and `read` has a stub that is a `SnapshotStore`. The stub's calls are billed as one request each ([pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)).

## Memory store

`createMemorySnapshotStore()` is for one process: tests and development. It copies entries in and out.

## Limits

- The order is only as good as `at`. A writer whose clock runs ahead blocks the others until their clocks pass its time. Two refreshes in the same millisecond have an equal `at`, and the one that arrives last stays.
- Clock times and commit numbers cannot be mixed for one name.
- Not included: scheduling refreshes, a version of the content, expiry and deletion, and a store for Cloudflare KV, which [is not meant for atomic operations](https://developers.cloudflare.com/kv/concepts/how-kv-works/) and lets the last of two concurrent writes win.
