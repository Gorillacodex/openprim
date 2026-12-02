import { createD1Client, isD1BatchError } from '@openprim/db/sqlite/d1'
import { sql } from 'drizzle-orm'
import { Miniflare } from 'miniflare'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ContentDefinitionError,
  defineContentStatus,
  defineContentType,
  prepareCreateContentStatusD1,
  prepareCreateContentTypeD1,
  resolveContentStatus,
  resolveContentType,
  type ContentDefinitionD1CreationDependencies,
  type ContentStatusDefinition,
} from './index.js'
import { admin, bookType } from './lifecycle.test-helpers.js'
import { contentModelForwardMigrationSql } from './migrations/content-model.js'

const status: ContentStatusDefinition = {
  key: 'review', label: '  Review  ', published: false, internal: false, excludeFromSearch: true,
  publiclyQueryable: false, showInAdminAll: true, showInAdminStatusFilter: true,
  dateLabel: 'lastModified', transitionInput: 'none',
}
const workers: Miniflare[] = []
afterEach(async () => { await Promise.all(workers.splice(0).map(worker => worker.dispose())) })

async function fixture() {
  const worker = new Miniflare({
    modules: true, d1Databases: ['DB'],
    script: 'export default { fetch() { return new Response(null); } }',
  })
  workers.push(worker)
  const db = createD1Client(await worker.getD1Database('DB'))
  const foundation = [
    `CREATE TABLE content_entries (id TEXT PRIMARY KEY, slug TEXT NOT NULL, type TEXT NOT NULL, title TEXT NOT NULL,
      body TEXT NOT NULL, status TEXT NOT NULL, visibility TEXT NOT NULL, published_at TEXT, author TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
    'CREATE TABLE authority (id TEXT PRIMARY KEY, policy TEXT NOT NULL)',
    'CREATE TABLE audit (id TEXT PRIMARY KEY, event TEXT NOT NULL)',
    'CREATE TABLE outbox (id TEXT PRIMARY KEY, event TEXT NOT NULL)',
    "INSERT INTO authority VALUES ('admin', 'p1')",
  ]
  for (const statement of [...foundation, ...contentModelForwardMigrationSql('d1')]) await db.execute(sql.raw(statement))
  return db
}

const deps: ContentDefinitionD1CreationDependencies = {
  async authorize(db, principal, action, key) {
    expect(['createStatus:review', 'createType:book']).toContain(`${action}:${key}`)
    const [grant] = await db.execute<{ policy: string }>(sql`SELECT policy FROM authority WHERE id = ${principal.id}`)
    if (!grant) throw new ContentDefinitionError('authorization-drift', 'unavailable')
    return { policyVersion: grant.policy, items: [db.prepare(sql`
      SELECT CASE WHEN EXISTS (SELECT 1 FROM authority WHERE id = ${principal.id} AND policy = ${grant.policy})
        THEN 1 ELSE json_extract('not-json', '$') END`)] }
  },
  prepareAudit: (db, event) => db.prepare(sql`INSERT INTO audit VALUES (${event.id}, ${JSON.stringify(event)})`),
  prepareOutbox: (db, event) => db.prepare(sql`INSERT INTO outbox VALUES (${event.id}, ${JSON.stringify(event)})`),
}

describe('native D1 definition creation', () => {
  it('commits the canonical type and status results, immutable history, and both effects once', async () => {
    const db = await fixture()
    const typeInput = { definition: { ...bookType(), active: false }, operationId: 'create-type' }
    const statusInput = { definition: status, operationId: 'create-status' }
    const [type, workflow] = await Promise.all([
      prepareCreateContentTypeD1(db, admin, typeInput, deps),
      prepareCreateContentStatusD1(db, admin, statusInput, deps),
    ])
    expect(await db.execute(sql`SELECT operation_id FROM content_lifecycle_journal`)).toEqual([])
    await db.batch(type.items)
    await db.batch(workflow.items)
    expect(await resolveContentType(db, 'book')).toEqual(type.result)
    expect(await resolveContentStatus(db, 'review')).toEqual(workflow.result)
    expect(type.result).toMatchObject({ origin: 'db', active: true, version: 1, revision: 1 })
    expect(workflow.result).toMatchObject({ origin: 'db', active: true, version: 1, revision: 1, label: 'Review' })
    expect(await db.execute(sql`SELECT definition_kind AS kind, revision FROM content_definition_versions ORDER BY kind`))
      .toEqual([{ kind: 'status', revision: 1 }, { kind: 'type', revision: 1 }])

    const typeReplay = await prepareCreateContentTypeD1(db, admin, typeInput, deps)
    const statusReplay = await prepareCreateContentStatusD1(db, admin, { ...statusInput, definition: { ...status, label: 'Review' } }, deps)
    await db.batch(typeReplay.items)
    await db.batch(statusReplay.items)
    expect(typeReplay.result).toEqual(type.result)
    expect(statusReplay.result).toEqual(workflow.result)
    const audit = await db.execute<{ event: string }>(sql`SELECT event FROM audit ORDER BY json_extract(event, '$.definitionKind')`)
    expect(await db.execute(sql`SELECT event FROM outbox ORDER BY json_extract(event, '$.definitionKind')`)).toEqual(audit)
    expect(audit.map(row => JSON.parse(row.event))).toEqual([
      { id: expect.any(String), version: 1, kind: 'dbDefinitionCreated', operationId: statusInput.operationId,
        principalId: admin.id, definitionKind: 'status', definitionKey: 'review', definitionHash: workflow.result.canonicalHash,
        revision: 1, authorizationPolicyVersion: 'p1' },
      { id: expect.any(String), version: 1, kind: 'dbDefinitionCreated', operationId: typeInput.operationId,
        principalId: admin.id, definitionKind: 'type', definitionKey: 'book', definitionHash: type.result.canonicalHash,
        revision: 1, authorizationPolicyVersion: 'p1' },
    ])
    await expect(prepareCreateContentStatusD1(db, admin, { ...statusInput, definition: { ...status, label: 'Other' } }, deps))
      .rejects.toMatchObject({ code: 'operation-conflict' })
    await expect(prepareCreateContentStatusD1(db, { ...admin, tenantId: 'other' }, statusInput, deps))
      .rejects.toMatchObject({ code: 'operation-conflict' })
  })

  it('rejects reserved keys after authority and fences concurrent and historical claims', async () => {
    const db = await fixture()
    const submitted = { definition: bookType(), operationId: 'type' }
    const codeTypes = [defineContentType(bookType())]
    const codeStatuses = [defineContentStatus(status)]
    await expect(prepareCreateContentTypeD1(db, admin, { ...submitted, definition: { ...bookType(), key: true as never } }, deps))
      .rejects.toMatchObject({ code: 'invalid-definition', field: 'key' })
    await expect(prepareCreateContentStatusD1(db, admin, { definition: { ...status, key: true as never }, operationId: 'status' }, deps))
      .rejects.toMatchObject({ code: 'invalid-definition', field: 'key' })
    await expect(prepareCreateContentTypeD1(db, { ...admin, id: 'unknown' }, submitted, deps, { codeTypes }))
      .rejects.toMatchObject({ code: 'authorization-drift' })
    await expect(prepareCreateContentTypeD1(db, admin, submitted, deps, { codeTypes }))
      .rejects.toMatchObject({ code: 'definition-conflict' })
    await expect(prepareCreateContentStatusD1(db, admin, { definition: status, operationId: 'status' }, deps, { codeStatuses }))
      .rejects.toMatchObject({ code: 'definition-conflict' })
    const [first, race] = await Promise.all([
      prepareCreateContentTypeD1(db, admin, submitted, deps),
      prepareCreateContentTypeD1(db, admin, { ...submitted, operationId: 'race' }, deps),
    ])
    await db.batch(first.items)
    await expect(db.batch(race.items)).rejects.toSatisfy(isD1BatchError)
    await db.execute(sql`DELETE FROM content_type_definitions WHERE key = 'book'`)
    await expect(prepareCreateContentTypeD1(db, admin, { ...submitted, operationId: 'reuse-key' }, deps))
      .rejects.toMatchObject({ code: 'definition-conflict' })
  })

  it('aborts late-effect failures, authority drift, and changes to exact replay evidence', async () => {
    const db = await fixture()
    const submitted = { definition: status, operationId: 'status' }
    const invalid = await prepareCreateContentStatusD1(db, admin, submitted, {
      ...deps, prepareOutbox: prepare => prepare.prepare(sql`INSERT INTO outbox VALUES (NULL, NULL)`),
    })
    await expect(db.batch(invalid.items)).rejects.toSatisfy(isD1BatchError)
    expect(await db.execute(sql`SELECT id FROM audit`)).toEqual([])
    expect(await db.execute(sql`SELECT operation_id FROM content_lifecycle_journal`)).toEqual([])
    expect(await db.execute(sql`SELECT key FROM content_status_definitions`)).toEqual([])
    expect(await db.execute(sql`SELECT definition_key FROM content_definition_versions`)).toEqual([])

    const stale = await prepareCreateContentStatusD1(db, admin, submitted, deps)
    await db.execute(sql`UPDATE authority SET policy = 'p2'`)
    await expect(db.batch(stale.items)).rejects.toSatisfy(isD1BatchError)
    const current = await prepareCreateContentStatusD1(db, admin, submitted, deps)
    await db.batch(current.items)
    const replay = await prepareCreateContentStatusD1(db, admin, submitted, deps)
    await db.execute(sql`UPDATE content_lifecycle_journal SET payload = payload || ' ' WHERE operation_id = 'status'`)
    await expect(db.batch(replay.items)).rejects.toSatisfy(isD1BatchError)
    const freshReplay = await prepareCreateContentStatusD1(db, admin, submitted, deps)
    await db.execute(sql`DELETE FROM authority`)
    await expect(db.batch(freshReplay.items)).rejects.toSatisfy(isD1BatchError)
    expect(await db.execute(sql`SELECT id FROM audit`)).toHaveLength(1)
  })
})
