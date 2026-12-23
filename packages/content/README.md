# @openprim/content

Posts and pages with drafts, scheduling, revision history and feeds.

More on the package page: [openprim.net/packages/content](https://openprim.net/packages/content)

```sh
npm install @openprim/content @openprim/db drizzle-orm @electric-sql/pglite
```

```ts
import { contentSchema, getBySlug, publish, put, type Sanitize } from '@openprim/content'
import { feedFrom } from '@openprim/content/feed'
import { createPgliteClient } from '@openprim/db/postgres/pglite'

declare const sanitize: Sanitize // your HTML sanitizer: (html: string) => string

const db = createPgliteClient({ schema: contentSchema })
const editor = { id: 'user-1', canPublish: true }

const draft = await put(db, { type: 'post', slug: 'hello', title: 'Hello', body: '<p>Hi</p>' }, editor, sanitize)
await publish(db, draft.id, editor)

const post = await getBySlug(db, 'post', 'hello') // no viewer: only published, public entries
const rss = await feedFrom(db, { type: 'post' }, 'rss', {
  title: 'Example blog',
  siteUrl: 'https://example.com',
  feedUrl: 'https://example.com/feed.xml',
})
```

Create the tables from `contentSchema` with your migration tool. The example runs on PGlite, a Postgres that lives inside your process. In production, use another client from `@openprim/db`.

| Import | What it has |
| --- | --- |
| `@openprim/content` | Entries, visibility, content types and statuses, search, import and export |
| `@openprim/content/feed` | RSS and JSON feeds |
| `@openprim/content/revisions` | Saved versions of an entry |
| `@openprim/content/taxonomy` | Categories and tags |
| `@openprim/content/settings` | A key-value store for site settings |
| `@openprim/content/privacy` | Cookie consent state and a draft privacy policy |

`put` runs the HTML through the sanitizer you give it. Build the actor on your server, from the session. To put scheduled entries live, call `promoteScheduled` from a scheduled job. On Cloudflare D1, use the functions that end in `D1`.
