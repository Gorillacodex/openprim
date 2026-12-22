# @openprim/record-store

Append records and page through them, in memory, in Postgres or in D1.

```sh
npm install @openprim/record-store
```

```ts
import { makeInMemoryRecordStore } from '@openprim/record-store'

const signups = makeInMemoryRecordStore<{ email: string }>()

await signups.append({ email: 'ada@example.com' })

const { items, nextCursor } = await signups.list({ limit: 20 }) // newest first
if (nextCursor) await signups.list({ limit: 20, cursor: nextCursor })
```

The same interface works over a database:

| Import | What it has |
| --- | --- |
| `@openprim/record-store/querier` | `makeQuerierRecordStore(db)` for PostgreSQL (peer: `drizzle-orm`) |
| `@openprim/record-store/d1` | `makeD1RecordStore(d1, table)` for Cloudflare D1 |

## Limits

- It appends and lists. There is no update, delete or filter.
- Records go through JSON, so a `Date` comes back as text.
