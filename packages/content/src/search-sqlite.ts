import * as drizzle from 'drizzle-orm'
import type { Querier } from '@openprim/db'
import type { SearchProvider } from '@openprim/search'
import { type Actor } from './authz.js'
import { contentEntries, type ContentSchema } from './schema.js'
import { safeSnippet, SNIPPET_MARKERS } from './search-snippet.js'
import { protectedSearchPredicate, visibilityPredicate } from './store.js'

/**
 * FTS5 migration for SQLite — creates virtual table + triggers to sync.
 * Host runs this AFTER the main content_entries table exists.
 */
export const contentFts5MigrationSql = `
CREATE VIRTUAL TABLE IF NOT EXISTS content_entries_fts USING fts5(
  title,
  body,
  content='content_entries',
  content_rowid='rowid'
);

-- Triggers to keep FTS index in sync
CREATE TRIGGER IF NOT EXISTS content_entries_fts_ai AFTER INSERT ON content_entries BEGIN
  INSERT INTO content_entries_fts(rowid, title, body)
  VALUES (new.rowid, new.title, new.body);
END;

CREATE TRIGGER IF NOT EXISTS content_entries_fts_ad AFTER DELETE ON content_entries BEGIN
  INSERT INTO content_entries_fts(content_entries_fts, rowid, title, body)
  VALUES ('delete', old.rowid, old.title, old.body);
END;

CREATE TRIGGER IF NOT EXISTS content_entries_fts_au AFTER UPDATE ON content_entries BEGIN
  INSERT INTO content_entries_fts(content_entries_fts, rowid, title, body)
  VALUES ('delete', old.rowid, old.title, old.body);
  INSERT INTO content_entries_fts(rowid, title, body)
  VALUES (new.rowid, new.title, new.body);
END;
`.trim()

export type ContentSearchCtx = { db: Querier<ContentSchema>; viewer?: Actor | null }

export function createContentSqliteSearchProvider(opts?: {
  types?: string[]
}): SearchProvider<ContentSearchCtx> {
  const types = opts?.types

  return async (query, ctx, window) => {
    if (!query.trim()) return { hits: [], total: 0 }

    // Escape FTS5 special chars and wrap in quotes for phrase matching
    const sanitized = query.replace(/["'[\]]/g, ' ').trim()
    if (!sanitized) return { hits: [], total: 0 }

    const conditions = [drizzle.sql`content_entries_fts MATCH ${sanitized}`]
    const vis = visibilityPredicate(ctx.viewer)
    if (vis) conditions.push(vis)
    const unprotected = protectedSearchPredicate(ctx.viewer)
    if (unprotected) conditions.push(unprotected)
    if (types && types.length > 0) conditions.push(drizzle.inArray(contentEntries.type, types))
    const where = drizzle.and(...conditions)!

    type Row = {
      id: string
      title: string
      rank: number
      snippet_html: string
      total: number
    }

    // The tables keep their own names here, because the visibility predicate refers to content_entries.
    const result = await ctx.db.execute(drizzle.sql`
      SELECT
        content_entries.id,
        content_entries.title,
        -bm25(content_entries_fts) AS rank,
        snippet(content_entries_fts, 1, ${drizzle.sql.raw(SNIPPET_MARKERS.start)}, ${drizzle.sql.raw(SNIPPET_MARKERS.stop)}, '...', 30) AS snippet_html,
        (SELECT COUNT(*)
         FROM content_entries_fts
         JOIN content_entries ON content_entries.rowid = content_entries_fts.rowid
         WHERE ${where}
        ) AS total
      FROM content_entries_fts
      JOIN content_entries ON content_entries.rowid = content_entries_fts.rowid
      WHERE ${where}
      ORDER BY rank DESC, content_entries.published_at DESC
      LIMIT ${window.limit} OFFSET ${window.offset}
    `)

    const rows = normalizeExecuteRows<Row>(result)
    const total = rows[0]?.total ?? 0

    return {
      hits: rows.map((row) => ({
        entityType: 'content',
        id: row.id,
        rank: row.rank,
        title: row.title,
        snippetHtml: safeSnippet(row.snippet_html, { start: '<mark>', stop: '</mark>' }),
      })),
      total,
    }
  }
}

function normalizeExecuteRows<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[]
  const rows = (result as { rows?: T[] } | null)?.rows
  return rows ?? []
}