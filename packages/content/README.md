# @openprim/content

Posts and pages with drafts, scheduling, revisions, taxonomy and feeds.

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

Create the tables with your migration tool from the exported `contentSchema`. PGlite is an in-process PostgreSQL that is handy for trying this out. In production use one of the other `@openprim/db` clients.

| Import | What it has |
| --- | --- |
| `@openprim/content` | Entries, visibility, content types and statuses, search, import and export |
| `@openprim/content/feed` | RSS and JSON feeds |
| `@openprim/content/revisions` | Saved versions of an entry |
| `@openprim/content/taxonomy` | Categories and tags |
| `@openprim/content/settings` | A key-value store for site settings |
| `@openprim/content/privacy` | Cookie consent state and a draft privacy policy |

## Limits

- `put` stores what your sanitizer returns. The package includes no sanitizer.
- Build the actor on the server, from the session. The functions trust the capabilities you pass.
- A scheduled entry goes live when your own scheduled job calls `promoteScheduled`.
- PostgreSQL comes first. Some operations also have a Cloudflare D1 form; their names end in `D1`.
