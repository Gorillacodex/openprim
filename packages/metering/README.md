# @openprim/metering

Reserves, commits and releases usage against included units and hard limits.

```sh
npm install @openprim/metering @openprim/db drizzle-orm @electric-sql/pglite
```

```ts
import { createMetering, meteringSchema, pushSchema, type PolicyStore } from '@openprim/metering'
import { createPgliteClient } from '@openprim/db/postgres/pglite'

const db = createPgliteClient({ schema: meteringSchema })
await pushSchema(db)

const policies: PolicyStore = {
  // Read the customer's plan here. Returning null refuses the request.
  resolve: async (_subject, meter) => ({
    meter,
    includedUnits: 1_000n,
    overage: 'deny',
    period: { id: '2026', startsAt: new Date('2026-01-01'), endsAt: new Date('2027-01-01') },
    version: 'starter-1',
  }),
}
const metering = createMetering({ db, policies })

const reservation = await metering.reserve({
  subject: { tenantId: 'acme', account: 'acme' },
  meter: 'emails',
  units: 50n,
  idempotencyKey: 'campaign-1', // the same key again returns the same reservation
  expiresAt: new Date(Date.now() + 60_000),
})
// Do the work, then record what it really used. The rest is released.
await metering.commit(reservation.id, 42n)
```

PGlite is an in-process PostgreSQL that is handy for trying this out. In production use one of the other `@openprim/db` clients.

## Limits

- You write the `PolicyStore`.
- A reservation counts against the limit until you commit it, release it, or call `expireStale` from a scheduled job.
- It counts usage. It does not charge for it.
