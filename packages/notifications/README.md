# @openprim/notifications

Sends one event to email, web push and an in-app inbox, following each user's preferences.

```sh
npm install @openprim/notifications @openprim/db drizzle-orm @electric-sql/pglite
```

```ts
import { notify, type DedupStore, type PreferenceStore } from '@openprim/notifications'
import {
  createDbNotificationStore, createInboxChannel, notificationsSchema, notificationsTableSql,
} from '@openprim/notifications/inbox'
import { createPgliteClient } from '@openprim/db/postgres/pglite'

const db = createPgliteClient({ schema: notificationsSchema })
await db.$client.exec(notificationsTableSql())

// Keep both of these in your database. This is the smallest version that works.
const sent = new Set<string>()
const dedup: DedupStore = { seen: async (key) => sent.has(key), mark: async (key) => void sent.add(key) }
const preferences: PreferenceStore = { getEnabledChannels: async () => ['inbox', 'email'] }

const inbox = createDbNotificationStore(db)
const results = await notify(
  {
    id: 'order-7-shipped',
    type: 'order.shipped',
    userId: 'user-1',
    template: { subject: 'Order {{number}} is on its way', body: 'Follow it in your account.' },
    data: { number: '7' },
    recipients: { inbox: { userId: 'user-1' } },
  },
  { adapters: [createInboxChannel(inbox)], preferences, dedup },
)

const unread = await inbox.unreadCount('user-1') // 1
```

PGlite is an in-process PostgreSQL that is handy for trying this out. In production use one of the other `@openprim/db` clients. Add email with `createEmailChannel` from `/email`, and web push with `createWebPushChannel` from `/webpush`.

## Limits

- `notify` returns one result for each channel and does not throw when a channel fails. Check the results.
- It sends right away. Run it in a background job to keep requests fast.
- An event without an `id` or `dedupKey` can be delivered twice.
