# @openprim/fields

Custom fields for any record, including content blocks and faceted queries.

```sh
npm install @openprim/fields @openprim/db drizzle-orm @electric-sql/pglite
```

```ts
import { defineFieldGroup, fieldsSchema, getEntityValues, setEntityValues } from '@openprim/fields'
import { createPgliteClient } from '@openprim/db/postgres/pglite'

const db = createPgliteClient({ schema: fieldsSchema })

const specs = defineFieldGroup({
  key: 'specs',
  label: 'Specifications',
  location: { entityType: 'product' },
  fields: [
    { key: 'material', label: 'Material', type: 'text', required: true },
    { key: 'weight_g', label: 'Weight in grams', type: 'number', min: 0 },
  ],
})

const ref = { entityType: 'product', entityId: 'product-1' }
await setEntityValues(db, { id: 'user-1', canEditFields: true }, {
  ref, groupId: specs.key, resolved: specs, values: { material: 'Oak', weight_g: 1200 },
})

const values = await getEntityValues(db, ref, { entityType: 'product', codeGroups: [specs] })
```

Create the tables with your migration tool from the exported `fieldsSchema`. PGlite is an in-process PostgreSQL that is handy for trying this out. In production use one of the other `@openprim/db` clients.

The package also has content blocks, options pages, revisions, faceted queries, and import and export.

## Limits

- The actor's flags are the only permission check. The package does not know who owns a record, so check that first.
- `deleteEntityValues` takes no actor. Call it only after your own check.
