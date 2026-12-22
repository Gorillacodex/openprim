# What saving queries promises about age, timing and failure

`@openprim/query-react/persist` writes to browser storage itself, keeps old data out, and tells the host when it cannot save. Which queries are saved is in `2026-12-22-query-react-persist-opt-in-boundaries.md`. This document replaces what that one says about the persister and its late write.

## Why no persister

The module used `createSyncStoragePersister`, which TanStack has deprecated. It added nothing the module did not already do, and three things that hurt: it swallowed the error of a failed write, it wrote in a later task, so that a save could land after a sign-out, and it was a static import of an optional peer, so that importing the package failed without it. A save is now one `storage.setItem` in the task that made the entry. After uninstall there is no timer and no subscription left, so nothing can be written.

## Age

- `maxAgeMs` is compared with `state.dataUpdatedAt` of each query, at a save and at a restore. The time of the save says nothing about the data: a tab that saves every second would keep a value from last month young.
- A pending query is left out in both places, also when the host's filter accepts it. Its promise does not survive JSON, and `hydrate()` throws on what is left of it.
- A mutation has no age limit of its own. It is something a person did, and dropping it unsent after a day offline would lose it without a word. The time of the last save still bounds the whole entry, so a mutation that was left behind does not run weeks later.

## Timing

The first change starts a timer of `throttleMs`. Later changes do not move it, because the save reads the client when the timer ends and so includes them. Moving it would postpone the save, and with it the removal of a mutation that has run, for as long as changes keep coming.

## Failure

| What fails | Stored entry | `onError` |
| --- | --- | --- |
| `setItem`, or data that JSON cannot hold | Written again without queries. Removed if there are no mutations or that fails too | Called once |
| A host filter | Removed | Called |
| `getItem`, or an entry that is not JSON or has the wrong shape | Removed | Called |
| An entry of another version, another `buster`, or too old | Removed | Not called: expected after a release |
| `removeItem` | Stays | Not called again: the first error says enough |
| Access to `window.localStorage` | None | Not called: the browser has no storage for this page |

After a failed write the older entry must not stay, because it could hold a mutation that has already run. The second write drops every query and keeps the mutations: a query can be fetched again, and a mutation is something a person did. Trying with some of the queries is not included: `maxBytes` is the way to stay under the limit of the storage.

Neither a failure nor an error in the hook reaches the application.

## Clearing

- `userId` selects one entry, and `null` is the anonymous one. `undefined` clears every entry, as before: a sign-out that has lost the user must clear too much and not too little. `allUsers: true` wins over `userId`, and `allUsers: false` alone still means the anonymous entry.
- Clearing every entry needs `key` and `length` on the storage. Without them it throws. Doing nothing would leave the data of a person who has signed out.
- `persistKeyForUser` is the one place that builds a key.

## Not included

- Merging what several tabs save. They share one entry, and the last save decides.
- A save when the page closes.
- Expiry of data in a tab that stays open. An old value stays in memory until TanStack refetches or removes it.
