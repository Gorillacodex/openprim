---
"@openprim/query-react": minor
---

`@openprim/query-react/persist` saves a query only when its definition says so. Breaking at the seam, released as minor: this package is pre-1.0.0.

- Only a successful query with `meta: { persist: true }` is written to storage. Before, every successful query without `persist: false` was. Add the `meta` to the queries you want to keep across reloads. A host's own `shouldDehydrateQuery` still replaces the rule.
- Mutations are no longer saved. Before, every paused mutation was, with its variables. The new option `shouldDehydrateMutation` selects the ones to save. The client's default `dehydrate` filters switch neither back on.
- When nothing is left to save, nothing is written and the user's entry is removed.
- Saving no longer changes the live client. Before, each save added a copy of every paused mutation, and each copy could run when the network returned.
- A save that is under way when the host uninstalls is dropped. Before, it could be written just after `clearPersistedCache()` at sign-out.
- The stored entry has a format version. `installPersistence` discards an entry without it, so data saved by an earlier version is not restored.

At the upgrade, call `clearPersistedCache()` once per browser, before `installPersistence` (with your `keyPrefix` and `storage`, if you set them). Without it, old entries of other users in the same browser stay until those users sign in.
