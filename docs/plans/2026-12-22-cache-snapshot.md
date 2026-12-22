# Snapshot verification

1. With a fake clock and derivations finished by hand: a slow derivation that started first does not replace a faster one that started later, and in the other order the newer one replaces the older; `at` is taken before `derive`; a caller's own `at` orders writers whose clocks differ; no age removes a snapshot.
2. Several names: one `derive` and one `store.keep`, one `store.read`, a verdict per name; an omitted, `undefined`, extra or inherited name keeps nothing.
3. Failures: each row of the failure table in the boundary spec; `null`, `false`, `0` and `''` are kept.
4. One contract suite for every store (`src/snapshot/store-contract.ts`): the ordering rule, several entries, 300 entries, unusual names, refused calls that change nothing, and no shared references. It runs on the memory store under Node, and through the stub of real Durable Objects inside workerd, SQLite-backed and key-value-backed.
5. Only inside workerd: two racing writers in both orders, through the stub and inside the object; a read during a keep; a call of 201 names whose last value is too large; at most 128 keys per storage call in one transaction; the object's other keys; eviction from memory. Local workerd enforces neither the 128 keys nor the 128 KiB value limit, so the test enforces the first itself.
6. The stub is assigned to `SnapshotStore` in the test, and its result types are checked not to be `never`.
7. Break each guarantee once, one at a time: a test fails for each.
8. Run the `@openprim/cache` build, typecheck and tests, and compile the README's Durable Object example.
