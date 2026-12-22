# @openprim/tenancy

Tenants, members and roles, with isolation by foreign key or Postgres row-level security.

```sh
npm install @openprim/tenancy
```

```ts
import { createMemoryTenancyStore, createTenancy } from '@openprim/tenancy'
import { createFlatRbac } from '@openprim/tenancy/rbac-flat'

const tenancy = createTenancy({ store: createMemoryTenancyStore(), rbac: createFlatRbac() })

const acme = await tenancy.createTenant({ slug: 'acme', name: 'Acme', ownerId: 'user-1' })
await tenancy.addMember({ tenantId: acme.id, userId: 'user-2', roleKey: 'moderator', status: 'active' })

await tenancy.resolveCapabilities('user-2', acme.id) // ['moderate_posts', 'ban_users', 'read', 'create_post']
await tenancy.resolveCapabilities('stranger', acme.id) // []
```

| Import | What it has |
| --- | --- |
| `@openprim/tenancy/rbac-flat` | Roles from a map you pass in |
| `@openprim/tenancy/rbac-triad` | Roles and permissions in your database (peer: `drizzle-orm`) |
| `@openprim/tenancy/isolation-rls` | `runInTenant` and `tenantPolicyDDL`, for PostgreSQL row-level security (peer: `drizzle-orm`) |
| `@openprim/tenancy/isolation-fk` | `createFkIsolation`, a query wrapper for tables with a tenant column (peer: `drizzle-orm`) |

With row-level security, PostgreSQL itself keeps tenants apart. `runInTenant` refuses to run as a superuser or as a role that bypasses the policies.

## Limits

- The only tenant store included keeps everything in memory. A real application implements `TenancyStore` over its own tables.
- `createTenancy` keeps no data apart by itself. Choose one of the isolation imports and use it for every query.
- You create the restricted database role and run the policy statements.
