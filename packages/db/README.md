# Database query and transaction contracts

Use the public driver subpath matching your deployment. Core query/transaction types are
schema-generic; no domain table or provider-specific database connection is created by core.

## Host-owned node-postgres Pool

```ts
import pg from 'pg'
import { createNodePgClient } from '@openprim/db/postgres/node-pg'

const pool = new pg.Pool({ connectionString: databaseUrl })
const db = createNodePgClient({ pool, schema })
await db.transaction(async tx => {
  // The original Platform transaction owner supplies and invalidates this callback handle.
  await tx.insert(schema.example).values({ id: 'example' })
})
await pool.end()
```

Install the optional `pg` peer only when selecting this adapter. The host owns pool settings,
lifecycle and error reporting. The adapter performs no migration, eager query or automatic
connection closure. It retains NodePgDatabase raw result typing and schema relational queries,
while its transaction callback is assignable to Platform's native mutation contract.

Do not cast arbitrary database/client objects into `PostgresTransaction`. The capability
exists only inside the original adapter callback, is different in nested savepoints and is
invalid after callback completion. Catching a failed nested operation cannot make the outer
transaction commit a partially successful financial operation. Current transaction identity
and operation-tracking algorithms are shared unchanged by all native driver adapters.

Invalid constructor pool/schema shapes throw `NodePgConfigurationError`; its structural
`isNodePgConfigurationError` guard distinguishes known configuration failures without exposing
connection secrets. Network/query errors remain the driver's actual failures.

## Catching N+1 queries in tests

`@openprim/db/testing` checks that an operation sends the same number of queries whatever the number
of rows. Every client factory of this package accepts Drizzle's `logger`, and the counter is one:

```ts
import { createPgliteClient } from '@openprim/db/postgres/pglite'
import { createQueryCounter, expectQueriesIndependentOf, expectQueryBudget } from '@openprim/db/testing'

const counter = createQueryCounter()
const db = createPgliteClient({ schema, logger: counter })

await expectQueriesIndependentOf(counter, {
  seed: size => seedAuthors(db, size), // leaves exactly `size` rows; not counted
  run: () => listAuthorsWithBooks(db),
})
await expectQueryBudget(counter, 3, () => listAuthorsWithBooks(db))
```

- `expectQueriesIndependentOf(counter, { sizes?, seed, run })` seeds and runs at 1 and then 10 rows
  (or your two `sizes`). Different counts reject with both counts and the statement that repeated. It
  resolves to both measurements. Check their `result` too: a seed the operation cannot see also
  gives equal counts.
- `expectQueryBudget(counter, max, work)` rejects above `max` queries.
- `countQueries(counter, work)` only measures: `{ result, queries, statements }`.

Both expectations reject when the operation sent no queries, because a counter that is not attached
would otherwise always pass. Failures are plain `QueryCountError`s (`isQueryCountError`, with a
`reason`), so any test runner works. An error thrown by your own code comes through unchanged. One
counter measures one thing at a time: a parallel or nested measurement rejects with `overlap`.

**What is counted.** Each statement Drizzle hands to the driver counts once, also when it then fails.
The host may build Drizzle itself with `drizzle(client, { logger: counter })`.

| Client | `BEGIN`, `COMMIT`, `ROLLBACK` | Savepoints of nested transactions |
| --- | --- | --- |
| `node-pg`, `neon-serverless` | counted | counted |
| `pglite` | not counted | counted |
| `postgres-js` | not counted | not counted |

A budget can therefore differ between drivers. A `batch` of the D1 and Neon HTTP clients counts as
one query, however many statements it holds, and is listed as one text with the statements joined by
`;` and a newline. Drizzle's own `batch` on a handle you built yourself is not counted. Nothing sent
around Drizzle is counted, such as `db.$client` or a D1 binding used directly. Everything else that
uses the same client during a measurement is counted, so await all the work inside it.

**Privacy.** Reports hold SQL text and counts, never bound parameter values. Values written into the
SQL text itself, for example with `sql.raw`, are part of that text. A failed query rejects with
Drizzle's own error, which does list its parameters. Any other `logger` you pass to a client also
receives the parameter values.

## Owned Neon operation deadlines (candidate)

The serverless adapter accepts an optional operation with an AbortSignal and a remainingMs() callback from the caller's original monotonic deadline. This opts into the existing terminating lifecycle, including when poolConfig is omitted. New native allocations clamp supported configuration timeouts to remaining time; dispatch and late-success admission are sealed after abort/expiration. The guard invokes existing owned termination, never substitutes a timeout race for settlement. Always await close()/terminate() and preserve uncertain commit/cleanup outcomes. A deadline callback cannot extend the initial deadline. NeonOperationError and isNeonOperationError expose safe typed reasons without connection secrets.

Source-level regressions accompany this candidate. Native qualification, registry publication and consumer adoption remain required; this document does not claim a hard wall-clock return or server rollback after transport closure.
