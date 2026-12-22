import { sql } from 'drizzle-orm'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Querier } from '@openprim/db'
import { createD1Client } from '@openprim/db/sqlite/d1'
import type { Actor } from './authz.js'
import type { ContentSchema } from './schema.js'
import { safeSnippet } from './search-snippet.js'
import { createContentSqliteSearchProvider } from './search-sqlite.js'

const entries = [
  { id: 'public', status: 'published', visibility: 'public', body: '<p>alpha <img src=x onerror="alert(1)"> &amp; more</p>' },
  { id: 'draft', status: 'draft', visibility: 'public', body: 'alpha' },
  { id: 'members', status: 'published', visibility: 'members', body: 'alpha' },
  { id: 'locked', status: 'published', visibility: 'public', body: 'alpha secret' },
]

describe('content search on D1', () => {
  let worker: Miniflare
  let db: Querier<ContentSchema>
  beforeAll(async () => {
    worker = new Miniflare({ modules: true, script: 'export default { fetch(){ return new Response("ok") } }', d1Databases: ['DB'] })
    const binding = await worker.getD1Database('DB')
    await binding.exec('CREATE TABLE content_entries (id TEXT PRIMARY KEY, type TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL, visibility TEXT NOT NULL, published_at TEXT, author TEXT NOT NULL)')
    await binding.exec('CREATE TABLE content_password_credentials (entry_id TEXT PRIMARY KEY)')
    await binding.exec("CREATE VIRTUAL TABLE content_entries_fts USING fts5(title, body, content='content_entries', content_rowid='rowid')")
    const client = createD1Client(binding)
    for (const entry of entries) {
      await client.execute(sql`INSERT INTO content_entries (id, type, title, body, status, visibility, author)
        VALUES (${entry.id}, 'post', ${entry.id}, ${entry.body}, ${entry.status}, ${entry.visibility}, 'writer')`)
    }
    await client.execute(sql`INSERT INTO content_entries_fts(rowid, title, body) SELECT rowid, title, body FROM content_entries`)
    await client.execute(sql`INSERT INTO content_password_credentials (entry_id) VALUES ('locked')`)
    db = client as unknown as Querier<ContentSchema>
  }, 60_000)
  afterAll(async () => { await worker?.dispose() })

  const search = async (viewer: Actor | null, types?: string[]) => {
    const { hits, total } = await createContentSqliteSearchProvider(types ? { types } : undefined)('alpha', { db, viewer }, { limit: 10, offset: 0 })
    expect(total).toBe(hits.length)
    return hits.map((hit) => hit.id).sort()
  }

  it('returns only what the viewer may read', async () => {
    expect(await search(null)).toEqual(['public'])
    expect(await search({ id: 'm', canViewMembers: true })).toEqual(['members', 'public'])
    expect(await search({ id: 'writer' })).toEqual(['draft', 'locked', 'members', 'public'])
    expect(await search({ id: 'e', canEditAny: true })).toEqual(['draft', 'locked', 'members', 'public'])
    expect(await search(null, ["po'st"])).toEqual([])
  })

  it('marks the match and leaves no other markup in the snippet', async () => {
    const { hits } = await createContentSqliteSearchProvider()('alpha', { db, viewer: null }, { limit: 10, offset: 0 })
    expect(hits[0]?.snippetHtml).toContain('<mark>alpha</mark>')
    expect(hits[0]?.snippetHtml?.replace(/<\/?mark>/g, '')).not.toMatch(/[<>"]/)
    expect(hits[0]?.snippetHtml).toContain('&amp; more')
  })
})

describe('safeSnippet', () => {
  it('escapes a tag that the excerpt cut in half', () => {
    const mark = { start: '<mark>', stop: '</mark>' }
    expect(safeSnippet('x" onerror=alert(1)> \u0001hit\u0002 <img src=x onerror=alert(1) ', mark))
      .toBe('x&quot; onerror=alert(1)&gt; <mark>hit</mark> &lt;img src=x onerror=alert(1) ')
  })
})
