---
"@openprim/db": minor
---

Add `@openprim/db/testing`, test helpers that catch N+1 queries. `expectQueriesIndependentOf(counter, { sizes?, seed, run })` runs an operation with 1 and 10 rows (or your sizes) and rejects when the number of queries differs, naming both counts and the statement that repeated. `expectQueryBudget(counter, max, work)` rejects above a maximum, and `countQueries(counter, work)` returns the result, the count and the statement texts. Both expectations also reject when no query was counted, so a counter that is not attached cannot pass. Reports never hold bound parameter values, and no test runner is required.

Every client factory (`neon-http`, `neon-serverless`, `postgres-js`, `pglite`, `node-pg` and `sqlite/d1`) now accepts Drizzle's `logger`; pass it a counter from `createQueryCounter()`. The D1 and Neon HTTP clients report a batch to the logger as one query.
