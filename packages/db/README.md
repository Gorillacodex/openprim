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

## Set-based reads and writes

`@openprim/db/set-based` handles a whole set of keys or rows in one statement instead of one round trip per item.

```ts
import { and, eq } from 'drizzle-orm'
import { anyOf, tuplesIn, insertMany, upsertMany } from '@openprim/db/set-based'

await db.select().from(orders).where(and(eq(orders.shopId, shopId), anyOf(orders.id, ids, 'uuid')))
await db.select().from(stock).where(tuplesIn([stock.warehouse, stock.sku], [warehouses, skus]))

await db.transaction(async (tx) => {
  await insertMany(tx, orders, newOrders)
  await upsertMany(tx, stock, levels, { target: [stock.warehouse, stock.sku], set: ['quantity'] })
})
```

> **Open the transaction yourself.** A large set is written in several statements. They are atomic only inside a
> transaction the caller opened. On a plain database handle each one commits by itself, so a failure leaves the earlier
> ones in place. Neon HTTP has no interactive transaction, so a set that needs more than one statement is never atomic there.

- `anyOf(column, values, type?)` is `column = any($1::type[])`, with all the values in one bound parameter.
  `tuplesIn(columns, valueLists, types?)` compares composite keys: tuple *i* is made of value *i* of each list. **An empty
  set matches nothing.** The type defaults to `text` and must be one of `text`, `uuid`, `smallint`, `integer`, `bigint`,
  `numeric`, `boolean`, `date`, `timestamp` and `timestamptz`. A `Date` is sent in UTC, as Drizzle's own date columns do.
  Null, undefined, NaN, infinite numbers, integers outside the safe range and invalid dates are rejected.
- `insertMany(tx, table, rows, { maxParams? })` and `upsertMany(tx, table, rows, { target, set, targetWhere?, setWhere?, maxParams? })`
  return the number of rows written, and send nothing for an empty list. `set` lists the columns an existing row takes from
  the incoming one, or is a Drizzle update set such as ``{ quantity: sql`${stock.quantity} + excluded.quantity` }``. A row
  that leaves out a listed column sets it to the column's default.
- A statement carries at most `maxParams` bind parameters, counted after Drizzle compiled it. The default is 32767, which
  every supported driver can send. The protocol allows 65535, but postgres-js refuses 65534 or more, and PGlite drops a
  statement over 32767 without an error.
- Two rows with the same conflict target are refused before anything is sent. `targetWhere` is not evaluated, so this
  includes rows that a partial unique index would leave out: write those in a separate call. Values that only the database finds equal,
  such as `1` and `1.0` in a numeric column, are refused by Postgres within one statement, but not across two.
- Refusals are `SetBasedError`, with a `reason` of `invalid-input`, `duplicate-target` or `row-too-large`: nothing was
  sent. The fourth reason, `unknown-row-count`, comes after a statement was sent, so outside a transaction rows may have
  been written. Recognize them with `isSetBasedError`. Database errors pass through unchanged.

This subpath is for Postgres only. **SQLite and D1 are not supported**: D1 allows 100 bound parameters per query, so
multi-row writes would need a different design, and SQLite has no array parameters.

## Owned Neon operation deadlines (candidate)

The serverless adapter accepts an optional operation with an AbortSignal and a remainingMs() callback from the caller's original monotonic deadline. This opts into the existing terminating lifecycle, including when poolConfig is omitted. New native allocations clamp supported configuration timeouts to remaining time; dispatch and late-success admission are sealed after abort/expiration. The guard invokes existing owned termination, never substitutes a timeout race for settlement. Always await close()/terminate() and preserve uncertain commit/cleanup outcomes. A deadline callback cannot extend the initial deadline. NeonOperationError and isNeonOperationError expose safe typed reasons without connection secrets.

Source-level regressions accompany this candidate. Native qualification, registry publication and consumer adoption remain required; this document does not claim a hard wall-clock return or server rollback after transport closure.
