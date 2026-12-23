# @openprim/query-react

More on the package page: [openprim.net/packages/query-react](https://openprim.net/packages/query-react)

Opt-in headless TanStack Query helpers. React and TanStack remain adopter-supplied peers; other OpenPrim packages do not depend on this package.

## Navigation preparation

Shared scheduling is independently available in `@openprim/util/preload`; no router or UI kit is required.

```tsx
import { createPreloader } from '@openprim/util/preload'
import { installPreloadPolicy, warmPreloads } from '@openprim/util/preload/browser'
import { createQueryPreloadTask, usePrefetchOnIntent } from '@openprim/query-react/prefetch'

// Construct once per application identity scope, never on every link render.
const coordinator = createPreloader()
const task = createQueryPreloadTask(queryClient, listQueryOptions())
const stopPolicy = installPreloadPolicy(coordinator)
// After the actual initial page is usable:
coordinator.setReady(true)
const stopWarmup = warmPreloads(coordinator, [task])
// In a component under QueryClientProvider:
const handlers = usePrefetchOnIntent(task.key, (_client, { signal }) => task.run(signal), { preloader: coordinator })
// Spread handlers on the host's semantic Link/button; navigate normally on click.
// On scope change/unmount, clean up owned work; identity cache clearing stays in the host:
stopWarmup()
stopPolicy()
coordinator.dispose()
```

Use the **same** query definitions for real screens and preparation. Use separate code-loader tasks instead of importing component bodies eagerly into a route registry. Successful work is not recorded in a permanent Set; query freshness/invalidation remains QueryClient's decision. `fetchQuery` failures become settled preparation outcomes, and the next intent may retry.

Keyboard/touch intent is immediate, hover has a short cancellable delay. Link cleanup only releases queued interest; it never cancels a request already used by a foreground screen. When the last screen using a request closes, the request is aborted only if its query function reads `signal`, as with any TanStack query; otherwise it finishes and fills the cache. Scope disposal aborts owned work and prevents an old query result from committing after cancellation. Host identity changes must also clear old queries before rendering another account. No automatic disk persistence is enabled by prefetching.

Each export has co-located behavioral tests.

## Saving queries across reloads

`@openprim/query-react/persist` keeps chosen query results in `localStorage`, one entry per user, and restores them when it is installed. A query is saved only if its definition says so with `meta: { persist: true }`.

```tsx
import { QueryClient, queryOptions } from '@tanstack/react-query'
import { clearPersistedCache, installPersistence } from '@openprim/query-react/persist'

// Keep the opt-in in the shared definition, so that every use of the key has it.
export const catalogOptions = queryOptions({
  queryKey: ['catalog'],
  queryFn: fetchCatalog,
  meta: { persist: true },
})

const queryClient = new QueryClient()
// In the browser, before the first render that reads the query. Restores synchronously.
const uninstall = installPersistence(queryClient, { userId: user.id, buster: BUILD_ID })

function signOut() {
  uninstall()
  queryClient.clear()
  clearPersistedCache() // the entries of all users in this browser
}
```

`clearPersistedCache({ userId: user.id })` removes the entry of one user, and `userId: null` the one saved while nobody was signed in. With `userId: undefined` it still removes them all. `persistKeyForUser(userId, keyPrefix)` gives the storage key of an entry.

Any script on the page can read `localStorage`, and the data stays on the computer after the browser is closed. Do not opt in tokens, secrets, or anything the next person at a shared computer must not see.

Never saved by default:

- A query whose `meta.persist` is not exactly `true`. Other truthy values do not count.
- An opted-in query that is pending, or whose last fetch failed.
- Mutations. This includes paused ones and their variables.

When nothing is left to save, nothing is written and this user's entry is removed. The client's own default `dehydrate` filters are not used.

What else decides whether a query is saved:

- TanStack keeps the options of the latest use of a key. A `useQuery` or a `fetchQuery` that fetches the same key without the `meta` ends the opt-in.
- A query leaves storage when TanStack removes it from memory, which happens after `gcTime` without use (five minutes by default). To keep it longer, raise `gcTime` in the client's default options. A restored query that nothing has mounted yet has only those defaults.
- `shouldDehydrateQuery` replaces the whole rule for queries. Only a pending query is never saved, whatever it answers: there is no data to restore.
- `shouldDehydrateMutation` selects mutations to save, with their variables. To run them after a reload, the host gives them a function with `queryClient.setMutationDefaults` and calls `queryClient.resumePausedMutations()` after `installPersistence`. Select only mutations that are safe to repeat: if the page closes after one has run and before the next save, it runs again.

### How long, how often, and when it fails

- `maxAgeMs` (24 hours) is the age of the data, counted from when it was fetched or set. Older data is neither saved nor restored, however often the entry around it was saved. A selected mutation has no such limit while a tab keeps saving, so that nothing a person did is dropped unsent. An entry that no tab has saved for `maxAgeMs` is discarded whole.
- `throttleMs` (one second) is the time from a change to its save. Changes in between are saved with it, and steady changes do not postpone it. A page closed in that time loses the last changes.
- `maxBytes` (4 MiB) drops the oldest queries first.
- `onError` receives the error when a save or a restore fails, for example because the storage is full. After a failed write the queries are dropped and the selected mutations are kept, if they fit. Otherwise the entry is removed, because an old one could hold a mutation that has already run. The next change tries again. Without the hook this is silent. When the browser blocks `localStorage`, nothing is saved and nothing fails.

Tabs of one user share an entry, and the last one to save decides what is in it.

### Upgrading from 0.1

Version 0.1 saved every successful query without `persist: false`, and every paused mutation. Add `meta: { persist: true }` to the queries you want to keep. `installPersistence` discards the old entry of the user it is called for. Old entries of other users in the same browser stay until those users sign in, so clear them at the upgrade, before `installPersistence`:

```ts
clearPersistedCache() // with the same keyPrefix and storage as installPersistence, if you set them
```

Run it once per browser, not at every start: it also removes what the new version has saved.

`@tanstack/query-sync-storage-persister` and `@tanstack/react-query-persist-client` are no longer needed. Remove them if nothing else uses them.

With your own `storage` that has no `key` and `length`, `clearPersistedCache()` now throws, because it cannot find the entries of all users. Before, it left them there and said nothing. Pass `userId`, or add the two members.
