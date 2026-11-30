import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { pgTable, text, uuid } from 'drizzle-orm/pg-core'

const itemsTable = pgTable('isolation_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  label: text('label').notNull(),
})

const orgIdTable = pgTable('isolation_org_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  orgId: uuid('org_id').notNull(),
  label: text('label').notNull(),
})

const unregisteredTable = pgTable('isolation_public_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  label: text('label').notNull(),
})

const missingColumnTable = pgTable('isolation_no_tenant', {
  id: uuid('id').primaryKey().defaultRandom(),
  label: text('label').notNull(),
})

const schema = {
  items: itemsTable,
  orgItems: orgIdTable,
  publicItems: unregisteredTable,
  noTenant: missingColumnTable,
}

const TENANT_A = '00000000-0000-4000-8000-000000000001'
const TENANT_B = '00000000-0000-4000-8000-000000000002'
const [{ ScopeViolationError }, { createFkIsolation }] = await Promise.all([
  import('../dist/index.js'),
  import('../dist/isolation-fk.js'),
])
const client = new PGlite()
try {
  const db = drizzle(client, { schema })
  await client.exec(`
    CREATE TABLE isolation_items (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      tenant_id uuid NOT NULL,
      label text NOT NULL
    );
    CREATE TABLE isolation_org_items (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      org_id uuid NOT NULL,
      label text NOT NULL
    );
    CREATE TABLE isolation_public_items (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      label text NOT NULL
    );
    CREATE TABLE isolation_no_tenant (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      label text NOT NULL
    );
  `)
  await db.insert(itemsTable).values([
    { tenantId: TENANT_A, label: 'a-only' },
    { tenantId: TENANT_B, label: 'b-only' },
  ])
  const scoped = createFkIsolation({ tables: [itemsTable] }).scopeQuerier(db, TENANT_A)
  let thrown
  try {
    scoped.select().from(unregisteredTable)
  } catch (error) {
    thrown = error
  }
  assert.ok(thrown instanceof ScopeViolationError)
  assert.equal(thrown.constructor, ScopeViolationError)
} finally {
  await client.close()
}
console.log('built tenancy constructor identity passed')
