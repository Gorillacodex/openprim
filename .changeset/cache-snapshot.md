---
"@openprim/cache": minor
---

Add `@openprim/cache/snapshot`: `createSnapshots({ store })` keeps answers that are derived ahead of time, so a page reads one stored value instead of running its queries. `refresh(name, derive)` takes the time before `derive` starts, and the store keeps a snapshot unless it has a later one, so a slow derivation of old data never replaces a newer result. `refreshMany` and `readMany` handle several names in one call to the store, a caller can pass its own `at`, and a failed refresh leaves the last snapshot in place. There is no expiry; `at` is returned with the value. The store is a new port, `SnapshotStore`, with `createDurableObjectSnapshotStore` in `@openprim/cache/snapshot/durable-object` for SQLite-backed and key-value-backed Durable Objects, and `createMemorySnapshotStore` in `@openprim/cache/snapshot/memory` for tests and development.
