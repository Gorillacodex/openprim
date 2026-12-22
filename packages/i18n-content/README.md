# @openprim/i18n-content

Stores translations of your own records, field by field, and marks stale ones.

```sh
npm install @openprim/i18n-content @openprim/db drizzle-orm @electric-sql/pglite
```

```ts
import { getTranslations, i18nContentSchema, markStale, pushSchema, setTranslation, upsertLanguage } from '@openprim/i18n-content'
import { createPgliteClient } from '@openprim/db/postgres/pglite'

const db = createPgliteClient({ schema: i18nContentSchema })
await pushSchema(db)
await upsertLanguage(db, { code: 'en', isActive: true, isDefault: true })
await upsertLanguage(db, { code: 'de', isActive: true })

const product = { entityType: 'product', entityId: 'product-1' }
await setTranslation(db, { ...product, fieldKey: 'title', locale: 'de', value: 'Eichentisch', sourceHash: 'hash-of-v1' })
await getTranslations(db, { ...product, locale: 'de' }) // { title: 'Eichentisch' }

// The original text changed, so translations made from the old one are out of date.
await markStale(db, { ...product, fieldHashes: { title: 'hash-of-v2' } })
```

PGlite is an in-process PostgreSQL that is handy for trying this out. In production use one of the other `@openprim/db` clients.

## Limits

- It stores translations; it does not make them. [`@openprim/i18n-translator`](https://www.npmjs.com/package/@openprim/i18n-translator) does, with an AI model.
- You compute the source hashes and call `markStale` when a text changes.
- A translation written with `manualOverride: true` is not replaced by a later write without it.
