# @openprim/helpdesk

Messages, status history, attachments and response deadlines for support cases you define.

```sh
npm install @openprim/helpdesk @openprim/db drizzle-orm @electric-sql/pglite
```

```ts
import { appendTransition, computeDue, helpdeskSchema, isValidTransition, postMessage } from '@openprim/helpdesk'
import { createPgliteClient } from '@openprim/db/postgres/pglite'

const db = createPgliteClient({ schema: helpdeskSchema })
const ticket = { parentType: 'ticket', parentId: 'ticket-42' } // a record in your own table

await postMessage(db, ticket, { authorType: 'customer', body: 'The invoice is missing.' })

const flow = { open: ['waiting', 'closed'], waiting: ['open', 'closed'] }
if (isValidTransition(flow, 'open', 'waiting')) {
  await appendTransition(db, ticket, { fromStatus: 'open', toStatus: 'waiting', actorId: 'agent-1' })
}

const dueAt = computeDue({ scopeKey: 'default', target: 'first-reply', dueMinutes: 240 }, new Date())
```

Create the tables with your migration tool from the exported `helpdeskSchema`. PGlite is an in-process PostgreSQL that is handy for trying this out. In production use one of the other `@openprim/db` clients.

## Limits

- There is no ticket table and no inbox. You own the ticket; this package stores what hangs off it.
- `appendTransition` records a change. It does not check it or update your ticket.
- No function checks who is asking. Do that before you call it.
