# @openprim/menus

Nested navigation menus that can be reordered.

```sh
npm install @openprim/menus @openprim/db drizzle-orm @electric-sql/pglite
```

```ts
import { addMenuItem, createMenu, getMenuTree, menusMigrationSql, menusSchema } from '@openprim/menus'
import { createPgliteClient } from '@openprim/db/postgres/pglite'

const db = createPgliteClient({ schema: menusSchema })
await db.$client.exec(menusMigrationSql())

const editor = { id: 'user-1', canManageMenus: true }
const menu = await createMenu(db, editor, { key: 'main', label: 'Main menu' })
const shop = await addMenuItem(db, editor, menu.id, { label: 'Shop', target: { kind: 'url', url: '/shop' } })
await addMenuItem(db, editor, menu.id, {
  parentId: shop.id,
  label: 'Tables',
  target: { kind: 'entity', entityType: 'category', entityId: 'tables' },
})

const tree = await getMenuTree(db, 'main') // { menu, items: [{ label: 'Shop', children: [...] }] }
```

PGlite is an in-process PostgreSQL that is handy for trying this out. In production use one of the other `@openprim/db` clients.

## Limits

- An entity target is stored as you give it. Turn it into a link yourself, and leave out records the visitor may not see.
- A menu holds up to 200 items, 5 levels deep.
- Links may be `http`, `https`, `mailto` or a path that starts with `/`.
