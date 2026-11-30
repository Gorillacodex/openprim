# Database query and transaction contracts

Use the public driver subpath matching your deployment. Core query/transaction types are
schema-generic; no domain table or provider-specific database connection is created by core.

## Host-owned node-postgres Pool

```ts
import pg from 'pg'
import { createNodePgClient } from '@platform-modules/db/postgres/node-pg'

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

## Owned Neon operation deadlines (candidate)

The serverless adapter accepts an optional operation with an AbortSignal and a remainingMs() callback from the caller's original monotonic deadline. This opts into the existing terminating lifecycle, including when poolConfig is omitted. New native allocations clamp supported configuration timeouts to remaining time; dispatch and late-success admission are sealed after abort/expiration. The guard invokes existing owned termination, never substitutes a timeout race for settlement. Always await close()/terminate() and preserve uncertain commit/cleanup outcomes. A deadline callback cannot extend the initial deadline. NeonOperationError and isNeonOperationError expose safe typed reasons without connection secrets.

Source-level regressions accompany this candidate. Native qualification, registry publication and consumer adoption remain required; this document does not claim a hard wall-clock return or server rollback after transport closure.
