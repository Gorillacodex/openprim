# @openprim/audit

An append-only record of who did what to which item.

```sh
npm install @openprim/audit @openprim/db drizzle-orm @electric-sql/pglite
```

```ts
import { auditSchema, listAudit, logAudit } from '@openprim/audit'
import { createPgliteClient } from '@openprim/db/postgres/pglite'

const db = createPgliteClient({ schema: auditSchema })

const result = await logAudit(db, {
  actorId: 'user-1',
  action: 'post.publish',
  entityType: 'post',
  entityId: 'post-7',
  tenantId: 'acme',
})
if (!result.logged) console.error('audit write failed', result.error)

const { items, nextCursor } = await listAudit(db, { tenant: 'acme', entityType: 'post' })
```

Create the tables with your migration tool from the exported `auditSchema`. PGlite is an in-process PostgreSQL that is handy for trying this out. In production use one of the other `@openprim/db` clients.

## Limits

- `logAudit` never throws. It returns `{ logged: false, error }`, so check the result if a missing record matters.
- Call it after your transaction commits. To commit the record together with your own change, insert into the exported `auditLog` table inside that transaction instead.
- The package only adds and reads records. It does not stop other code with database access from changing them.
