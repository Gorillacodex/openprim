import { DatabaseSync } from 'node:sqlite'
import type { Querier } from '@openprim/db'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { expect, it } from 'vitest'
import { addMenuItem, createMenu, getMenuTree, menusMigrationSql, type MenusSchema } from './index.js'

it('adds a relative navigation link on SQLite', async () => {
  const sqlite = new DatabaseSync(':memory:')
  try {
    sqlite.exec(menusMigrationSql())
    const db = drizzle(sqlite) as unknown as Querier<MenusSchema>
    const admin = { id: 'admin', canManageMenus: true }
    const menu = await createMenu(db, admin, { key: 'primary', label: 'Primary' })
    const target = { kind: 'url' as const, url: '/contact' }
    const item = await addMenuItem(db, admin, menu.id, { label: 'Contact', target })
    expect(await getMenuTree(db, menu.key)).toMatchObject({
      items: [{ id: item.id, label: 'Contact', url: '/contact', position: 0 }],
    })
  } finally {
    sqlite.close()
  }
})
