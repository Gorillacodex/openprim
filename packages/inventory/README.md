# @openprim/inventory

Stock accounting by location: receipts, issues, transfers, counts and cost of goods.

```sh
npm install @openprim/inventory @openprim/db drizzle-orm @electric-sql/pglite
```

```ts
import { getOnHand, inventorySchema, postIssue, postReceipt, pushSchema, stockItem, stockLocation } from '@openprim/inventory'
import { createPgliteClient } from '@openprim/db/postgres/pglite'

const db = createPgliteClient({ schema: inventorySchema })
await pushSchema(db)

const tenantId = crypto.randomUUID()
const locationId = crypto.randomUUID()
const itemId = crypto.randomUUID()
await db.insert(stockLocation).values({ id: locationId, tenantId, name: 'Main warehouse' })
await db.insert(stockItem).values({ id: itemId, tenantId, name: 'Oak table' })

const stock = { tenantId, itemId, locationId }
await postReceipt(db, { ...stock, qty: 10, unitCost: 80, occurredAt: new Date() })
await postIssue(db, { ...stock, qty: 3, method: 'weighted_average', occurredAt: new Date() })

const { qty } = await getOnHand(db, { tenantId, itemId }) // '7'
```

PGlite is an in-process PostgreSQL that is handy for trying this out. In production use one of the other `@openprim/db` clients. `transferStock`, `recordCount`, `getValuation` and `getCogs` cover transfers, counts, stock value and cost of goods.

## Limits

- An item is valued by weighted average or FIFO, chosen when you create it.
- This is stock accounting. To hold units during a checkout, use [`@openprim/commerce-inventory`](https://www.npmjs.com/package/@openprim/commerce-inventory).
- Take `tenantId` from the session. The functions trust it.
