# Persistence storage verification

1. Age: data is restored at exactly `maxAgeMs` and not one millisecond later, also from an entry saved just now. A query that gets too old leaves storage at the next save and stays in memory. A selected mutation stays while the tab saves, and goes with an entry nobody saved for `maxAgeMs`.
2. Timing: with a change every millisecond, a save happens once per `throttleMs`. After uninstall a save that was due does not happen.
3. Pending queries are not saved with a filter that accepts everything and no age limit. An entry that has one restores the rest.
4. Failures: a full storage, a filter that throws, a storage that fails at every call, a hook that throws, an entry that is not JSON or has the wrong shape, and a blocked `localStorage`. The application never sees an error, no older entry stays, and the next save works. When only the queries do not fit, or JSON cannot hold one, the selected mutations are still in storage.
5. Clearing: one user, the anonymous one, a custom prefix, `undefined`, both `allUsers` values, and a storage that cannot list its keys. `persistKeyForUser` gives the key that `installPersistence` uses.
6. Undo each guarantee in the source, one at a time: a test fails for each.
7. Remove both persister packages from the manifests and the lockfile. The root import works without them. `tools/bundle-check.mjs` looks for persistence code in the prefetch bundle, since the package names can no longer appear there.
8. Run the `@openprim/query-react` build, typecheck and tests, `tests/consumer/tests/instant-load.test.ts`, and the registry check.
