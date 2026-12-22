# Local cache verification

1. Invalidation, written first: `delete`, `clear` and `set` while a load runs, with the answer arriving afterwards; the same after a newer value was stored and pushed out; after many other deletes; for a key deleted twice. A load of another key is stored, until more than `maxEntries` keys were invalidated during it.
2. Failures: a load that rejects or throws, an answer `isFailure` names, and an `isFailure` that throws are passed on and not stored; a failed refresh and a failed `set` leave a fresh value.
3. Age, on an injected clock: served at `ttlMs - 1`, gone at `ttlMs`, counted from the start of the load and not renewed by reading; an answer that arrives too late is not stored and pushes nothing out; a shorter `ttlMs` limits what is served to its caller and how long the answer is kept; the default clock.
4. A clock that steps back, to before and to after the time a value was stored, with a value held and with a load running.
5. Order: two loads that start in the same millisecond and end in either order; a newer load that fails; a load that never ends holds up no other read.
6. The limit: the least recently used value goes first, `read` and `peek` count as a use, a replaced value pushes nothing out, an expired value goes before a fresh one, and a slow load is stored however many values came and went while it ran.
7. Values: `undefined` is not stored; `null`, `false`, `0` and `''` are; the stored object itself is returned.
8. Numbers: each invalid `maxEntries`, `ttlMs` and entry `ttlMs` is a `RangeError` before anything is served, loaded or stored.
9. Break each guard in the source once and see a test fail. Run the `@openprim/cache` build, typecheck and tests. No workerd test: the module uses no runtime API except `Date.now`.
