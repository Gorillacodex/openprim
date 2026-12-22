---
"@openprim/query-react": minor
---

`@openprim/query-react/persist` keeps its limits and says when it cannot save.

- `maxAgeMs` counts from when the data of a query was fetched or set. Before, every save started it again, so old data was restored for as long as something kept saving.
- `throttleMs` is the time from a change to its save. Before, every change postponed the save, so steady changes, such as polling, could prevent it for good.
- The new option `onError` receives what goes wrong with a save or a restore, such as a full storage. After a failed write the entry keeps only the mutations the host selected, or is removed if they do not fit either. Before, a failed write left the older entry in place and said nothing.
- `installPersistence` no longer throws when the browser blocks `localStorage`, when reading the storage fails, or when the entry holds a pending query or has the wrong shape. A pending query is never saved, also when `shouldDehydrateQuery` accepts it.
- `clearPersistedCache({ userId })` removes the entry of one user. Without `userId` it still removes all of them, and now throws when the storage has no `key` and `length` to find them with. Before, it did nothing.
- `persistKeyForUser(userId, keyPrefix)` takes the prefix. Before, its answer was wrong for a host that sets one.
- The optional peers `@tanstack/query-sync-storage-persister` and `@tanstack/react-query-persist-client` are gone. Before, importing `@openprim/query-react` failed without the first one.
