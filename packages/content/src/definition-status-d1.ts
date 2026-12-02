import { sql, type SQLWrapper } from 'drizzle-orm'
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import type { D1BatchItem, D1Client, D1PreparedContribution } from '@openprim/db/sqlite/d1'
import type { ContentPrincipal } from './authz.js'
import {
  __contentStatusChangeInternals,
  type ContentDefinitionAuthorization,
  type ContentDefinitionEvent,
  type ContentDefinitionImpact,
  type ContentStatusApplyInput,
  type ContentStatusPreviewInput,
} from './definition-lifecycle.js'
import { canonicalContentMigrationHash } from './migrations/content-model.js'
import { ContentDefinitionError, type ContentDefinitionExecutor } from './registry.js'
import type { CodeContentStatus, ContentStatusChangeStrategy, ResolvedContentStatus } from './status.js'

type D1StatusDb = Pick<D1Client, 'prepare' | 'execute'>
type Prepare = Pick<D1Client, 'prepare'>

export interface ContentStatusD1Dependencies {
  authorize(db: D1StatusDb, principal: ContentPrincipal, key?: string): Promise<{
    policyVersion: string
    items: readonly [D1BatchItem, ...D1BatchItem[]]
  }>
  prepareAudit(db: Prepare, event: ContentDefinitionEvent): D1BatchItem
  prepareOutbox(db: Prepare, event: ContentDefinitionEvent): D1BatchItem
}

const dialect = new SQLiteSyncDialect()
const encoder = new TextEncoder()
const maxEvidenceRows = 15_000

function assertStatementBounds(statement: SQLWrapper): void {
  const query = dialect.sqlToQuery(statement.getSQL())
  if (query.params.length > 100 || encoder.encode(query.sql).byteLength > 100_000 ||
      query.params.some(value => typeof value === 'string' && encoder.encode(value).byteLength > 1_000_000)) {
    throw new ContentDefinitionError('unsupported-capability', 'status evidence exceeds a D1 statement limit')
  }
}

function statusReads(db: D1StatusDb, deps: ContentStatusD1Dependencies) {
  const guards: D1BatchItem[] = []
  const prepared: Prepare = Object.freeze({
    prepare<Row>(statement: SQLWrapper): D1BatchItem<Row> {
      assertStatementBounds(statement)
      return db.prepare<Row>(statement)
    },
  })
  const reader: ContentDefinitionExecutor = {
    async execute<Row extends Record<string, unknown>>(statement: SQLWrapper): Promise<readonly Row[]> {
      const limited = sql`SELECT * FROM (${statement}) LIMIT ${maxEvidenceRows + 1}`
      assertStatementBounds(limited)
      const rows = await db.execute<Row>(limited)
      if (rows.length > maxEvidenceRows) {
        throw new ContentDefinitionError('unsupported-capability', 'status evidence exceeds the D1 row limit')
      }
      const first = rows[0]
      const unchanged = first ? (() => {
        const columns = Object.keys(first)
        const shape = sql.join(columns.map(column => sql.identifier(column)), sql`, `)
        const expected = JSON.stringify(rows.map(row => columns.map(column => row[column])))
        return sql`(SELECT COUNT(*) FROM observed) = ${rows.length}
          AND NOT EXISTS (SELECT json_array(${shape}) FROM observed EXCEPT SELECT value FROM json_each(${expected}))`
      })() : sql`NOT EXISTS (SELECT 1 FROM observed)`
      guards.push(prepared.prepare(sql`WITH observed AS (${statement}) SELECT CASE WHEN ${unchanged}
        THEN 1 ELSE json_extract('status evidence changed', '$') END AS ok`))
      return rows
    },
  }
  const authorization: ContentDefinitionAuthorization = {
    async assert(_reader, principal, _action, key) {
      const authority = await deps.authorize(db, principal, key)
      if (!authority?.policyVersion || !Array.isArray(authority.items) || authority.items.length === 0) {
        throw new ContentDefinitionError('authorization-drift', 'status authority is unavailable')
      }
      guards.push(...authority.items)
      return { policyVersion: authority.policyVersion }
    },
  }
  return { guards, prepared, reader, authorization }
}

function contribution<Result>(items: D1BatchItem[], result: Result): D1PreparedContribution<Result> {
  const [first, ...rest] = items
  if (!first || items.length > 50) throw new ContentDefinitionError('unsupported-capability', 'status contribution exceeds the D1 batch limit')
  return Object.freeze({ items: Object.freeze([first, ...rest] as const), result })
}

function assertStrategy(strategy: ContentStatusChangeStrategy): void {
  if (strategy?.kind === 'reject') return
  if (strategy?.kind === 'map' && typeof strategy.targetStatusKey === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(strategy.targetStatusKey)) return
  throw new ContentDefinitionError('invalid-definition', 'expected a supported status change strategy', 'strategy')
}

export async function preparePreviewContentStatusChangeD1(
  db: D1StatusDb,
  principal: ContentPrincipal,
  input: ContentStatusPreviewInput,
  deps: ContentStatusD1Dependencies,
  opts: { codeStatuses?: readonly CodeContentStatus[] } = {},
): Promise<D1PreparedContribution<ContentDefinitionImpact>> {
  assertStrategy(input.strategy)
  if (typeof input.key !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(input.key) ||
      !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1 ||
      (input.patch !== undefined && (!input.patch || typeof input.patch !== 'object' || Array.isArray(input.patch)))) {
    throw new ContentDefinitionError('invalid-definition', 'expected a valid status key, version and patch')
  }
  const { guards, prepared, reader, authorization } = statusReads(db, deps)
  const api = __contentStatusChangeInternals
  const plan = await api.planStatusImpact(reader, principal, input, authorization, opts)
  const token = await canonicalContentMigrationHash(plan)
  const operationId = `impact:${token}`
  const [existing] = await reader.execute<{ kind: string; state: string; payload: unknown }>(sql`
    SELECT kind, state, payload FROM content_lifecycle_journal WHERE operation_id = ${operationId}`)
  if (existing) {
    if (existing.kind !== 'definition-impact' || existing.state !== 'prepared' || typeof existing.payload !== 'string' ||
        await canonicalContentMigrationHash(JSON.parse(existing.payload)) !== token) {
      throw new ContentDefinitionError('stale-impact', 'stored status impact evidence is invalid')
    }
  } else {
    guards.push(prepared.prepare(api.definitionImpactInsert(plan, operationId)))
  }
  return contribution(guards, api.statusImpactResult(plan, token))
}

export async function prepareApplyContentStatusChangeD1(
  db: D1StatusDb,
  principal: ContentPrincipal,
  input: ContentStatusApplyInput,
  deps: ContentStatusD1Dependencies,
  opts: { codeStatuses?: readonly CodeContentStatus[] } = {},
): Promise<D1PreparedContribution<ResolvedContentStatus | null>> {
  assertStrategy(input.strategy)
  if (typeof input.impactToken !== 'string' || !/^[a-f0-9]{64}$/.test(input.impactToken) ||
      typeof input.operationId !== 'string' || !input.operationId.trim() || input.operationId.length > 256) {
    throw new ContentDefinitionError('invalid-definition', 'expected a valid impact token and operation ID')
  }
  const { guards, prepared, reader, authorization } = statusReads(db, deps)
  const { result, mutation } = await __contentStatusChangeInternals.planContentStatusChange(reader, principal, input, authorization, opts)
  if (mutation) {
    const event = Object.freeze(mutation.event)
    guards.push(...mutation.statements.map(statement => prepared.prepare(statement)), deps.prepareAudit(prepared, event), deps.prepareOutbox(prepared, event))
  }
  return contribution(guards, result)
}
