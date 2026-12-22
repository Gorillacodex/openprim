---
"@openprim/db": minor
---

Add `@openprim/db/set-based` for Postgres: one statement for a whole set of keys or rows instead of one round trip per item. `anyOf` and `tuplesIn` build conditions that bind each list as one array parameter; an empty set matches nothing. `insertMany` and `upsertMany` write many rows with as few statements as the bind parameter limit allows (32767 by default, up to 65535 with `maxParams`) and return the rows written with every supported Postgres driver, including postgres-js, which reports them differently. Several statements are atomic only inside a transaction the caller opened. Two rows with one conflict target are refused before anything is sent. Refusals are `SetBasedError`, recognized with `isSetBasedError`. SQLite and D1 are not supported.
