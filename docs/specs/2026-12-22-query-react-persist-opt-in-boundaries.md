# Saving queries is an opt-in

`@openprim/query-react/persist` writes a query to browser storage only when the query's own definition asks for it.

## Why

An application has many queries, and most of them hold something about the signed-in person. With a rule that saves everything except what is marked, one forgotten mark leaves personal data on the disk of a shared computer, and nothing shows the mistake. With the opposite rule a forgotten mark costs one request after a reload.

## What is saved

| Entry | Default | Host override |
| --- | --- | --- |
| Query | Only with status `success` and `meta.persist === true` | `shouldDehydrateQuery` replaces the whole rule |
| Mutation | None | `shouldDehydrateMutation` selects |

- The comparison is with `true`, not for truthiness, so a value that arrives in `meta` by accident does not opt a query in.
- Both filters are always passed to TanStack's `dehydrate()`. It fills a missing filter from the client's `defaultOptions.dehydrate`, then from its own default, which selects every paused mutation. Those defaults may be meant for something else, such as server rendering, and must not decide what goes to disk.
- `meta` is part of the stored query, so a restored query that nothing has mounted yet is still opted in at the next save. Once a component or a fetch uses the key, its options decide.

## A save

- It reads the client and changes nothing in it. `hydrate()` is for restoring only: it builds a new mutation for every stored one, whether or not the client already has it.
- With no query and no mutation to save, also after trimming to `maxBytes`, the user's entry is removed and nothing is written. If the selected mutations alone are over `maxBytes`, the entry is removed too: an older one could hold a mutation that has already run.
- The persister writes in a later task than the save. After uninstall that write is dropped, so that it cannot bring back an entry the host has just cleared at sign-out. The host therefore uninstalls first and clears second.
- Query cache events schedule a save. With `shouldDehydrateMutation`, mutation cache events do too. Otherwise a paused mutation might not be saved, and one that has run could stay in storage until some query changed. The time between the run and the next save remains: a page closed in it leaves the mutation in storage, so a selected mutation must be safe to repeat.

## Stored entry

`{ version: 1, buster, timestamp, clientState }` under `<keyPrefix>:<userId>`. `installPersistence` removes an entry with another version, or with none, and restores nothing from it. Entries written under the earlier rule have none.

Only the entry of the user being installed is read. Entries of other users under the same prefix stay until `installPersistence` runs for them or the host calls `clearPersistedCache()`.

## Not included

- Encryption, or any protection from other scripts on the page.
- A check of what an opted-in query contains.
- Resuming restored mutations. The host sets their defaults and calls `resumePausedMutations()`.
- Changes to `persistKeyForUser`, `clearPersistedCache` or the other options.
