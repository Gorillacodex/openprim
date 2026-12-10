import { sql } from 'drizzle-orm'
import { Miniflare } from 'miniflare'
import { afterEach, describe, expect, it } from 'vitest'
import { createD1Client } from '@openprim/db/sqlite/d1'
import { ContentValidationError } from './model.js'
import { scheduledPromotionStatement } from './store.js'

const workers: Miniflare[] = []
afterEach(async () => { await Promise.all(workers.splice(0).map((worker) => worker.dispose())) })

const now = new Date('2026-06-19T12:00:00.000Z')
const created = '2026-06-01T00:00:00.000Z'
const rows = [
  { id: 'e1', slug: 'allowed-due', status: 'scheduled', publishedAt: '2026-06-19T11:00:00.000Z' },
  { id: 'e2', slug: 'allowed-now', status: 'scheduled', publishedAt: now.toISOString() },
  { id: 'e3', slug: 'denied-due', status: 'scheduled', publishedAt: '2026-06-19T11:00:00.000Z' },
  { id: 'e4', slug: 'allowed-future', status: 'scheduled', publishedAt: '2026-06-19T12:00:00.001Z' },
  { id: 'e5', slug: 'allowed-undated', status: 'scheduled', publishedAt: null },
  { id: 'e6', slug: 'allowed-draft', status: 'draft', publishedAt: '2026-06-19T11:00:00.000Z' },
] as const

async function fixture() {
  const worker = new Miniflare({ modules: true, script: 'export default { fetch(){ return new Response("ok") } }', d1Databases: ['DB'] })
  workers.push(worker)
  const binding = await worker.getD1Database('DB')
  await binding.exec(`CREATE TABLE content_entries (id TEXT PRIMARY KEY, slug TEXT NOT NULL, type TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL, visibility TEXT NOT NULL, published_at TEXT, author TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`)
  const db = createD1Client(binding)
  for (const row of rows) {
    await db.execute(sql`INSERT INTO content_entries (id, slug, type, title, body, status, visibility, published_at, author, created_at, updated_at)
      VALUES (${row.id}, ${row.slug}, 'post', ${row.slug}, '', ${row.status}, 'public', ${row.publishedAt}, 'writer', ${created}, ${created})`)
  }
  return db
}

async function entries(db: Awaited<ReturnType<typeof fixture>>) {
  return db.execute<{ id: string; status: string; publishedAt: string | null; updatedAt: string }>(
    sql`SELECT id, status, published_at AS "publishedAt", updated_at AS "updatedAt" FROM content_entries ORDER BY id`)
}

describe('scheduled promotion on D1', () => {
  it('promotes due and eligible scheduled entries in one native batch statement', async () => {
    const db = await fixture()
    const statement = scheduledPromotionStatement(now, 'sqlite', sql`slug LIKE 'allowed-%'`)
    const [promoted] = await db.batch([db.prepare<{ id: string; slug: string; type: string }>(statement)])
    expect([...promoted].sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: 'e1', slug: 'allowed-due', type: 'post' },
      { id: 'e2', slug: 'allowed-now', type: 'post' },
    ])
    expect(await entries(db)).toEqual(rows.map((row) => ({
      id: row.id,
      status: row.id === 'e1' || row.id === 'e2' ? 'published' : row.status,
      publishedAt: row.publishedAt,
      updatedAt: row.id === 'e1' || row.id === 'e2' ? now.toISOString() : created,
    })))
    const [again] = await db.batch([db.prepare(statement)])
    expect(again).toEqual([])
  })

  it('rejects a missing or non-SQL eligibility predicate before any statement exists', async () => {
    const db = await fixture()
    for (const missing of [undefined, null, {}, "slug LIKE 'allowed-%'"]) {
      expect(() => scheduledPromotionStatement(now, 'sqlite', missing as never)).toThrow(ContentValidationError)
    }
    expect((await entries(db)).filter((row) => row.status === 'published')).toEqual([])
  })
})
