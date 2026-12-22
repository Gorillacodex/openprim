# @openprim/entitlements

Records which plan tier an account holds, until when, and that tier's quota numbers.

```sh
npm install @openprim/entitlements @openprim/db drizzle-orm @electric-sql/pglite
```

```ts
import { createEntitlements, entitlementsSchema, entitlementTierGrants } from '@openprim/entitlements'
import { createPgliteClient } from '@openprim/db/postgres/pglite'

const db = createPgliteClient({ schema: entitlementsSchema })
const entitlements = createEntitlements({ db })

// What the tier includes. You fill this table.
await db.insert(entitlementTierGrants).values({
  capability: 'plugin:seats', tier: 'pro', quotaKey: 'seats:max', quotaValue: 10,
})

await entitlements.setTier('account-1', { capability: 'plugin:seats', tier: 'pro' }, { expiresAt: new Date('2030-01-01') })

await entitlements.can('account-1', 'plugin:seats') // true until it expires or is revoked
await entitlements.quota('account-1', 'seats:max') // 10
```

Create the tables with your migration tool from the exported `entitlementsSchema`. PGlite is an in-process PostgreSQL that is handy for trying this out. In production use one of the other `@openprim/db` clients.

## Limits

- It records what an account holds. It does not charge for a plan or count usage; [`@openprim/metering`](https://www.npmjs.com/package/@openprim/metering) counts usage.
- `quota` finds the capability from the part of the key before the colon: `seats:max` belongs to `plugin:seats`. Without a live grant it returns 0.
- `setTier` throws for a tier that has no row in `entitlement_tier_grants`.
