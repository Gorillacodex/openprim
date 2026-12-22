# Opt-in persistence verification

1. Queries: only `meta.persist === true` is saved, next to missing, false and truthy values; pending and failed queries are not; a host filter replaces the rule; the client's default `dehydrate` filters change nothing; using a key without the `meta` ends the opt-in.
2. Mutations: a paused one is not saved by default. With the option, the selected ones are saved without a query event, leave storage after they have run, and are restored to run once.
3. A save causes no event in either cache, and after several saves a paused mutation exists once and runs once.
4. Reloads: a restored query that nothing mounted survives a save and a second reload. Entries with no version, another version or a version of another type are removed and restore nothing. Other users' entries stay until they sign in or `clearPersistedCache()` runs.
5. Sign-out leaves nothing in storage, also when a save has started and its write is still to come. Nothing to save: no write, and the user's entry is removed, also after garbage collection and when nothing fits in `maxBytes`.
6. Give the consumer harness query the opt-in. Its test fails at the cached boot without it.
7. Undo each guarantee in the source, one at a time: a test fails for each.
8. Run the `@openprim/query-react` build, typecheck and tests, and `tests/consumer/tests/instant-load.test.ts`.
