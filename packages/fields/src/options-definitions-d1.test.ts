import { createD1Client, isD1BatchError, type D1Client } from '@openprim/db/sqlite/d1'
import { sql, type SQLWrapper } from 'drizzle-orm'
import { Miniflare } from 'miniflare'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  defineOptionsPage,
  prepareCreateOptionsPageD1,
  prepareUpdateOptionsPageD1,
  resolveOptionsPages,
  type D1OptionsPageMutationInput,
  type FieldsContext,
  type OptionsPageDefinition,
} from './index.js'
import { fieldsRequestHash } from './definition-lifecycle.js'
import { fieldsRecursiveEavForwardMigrationSql } from './migrate.js'
import { fieldsRuntimeMigrationSql } from './revisions.js'

const definition: OptionsPageDefinition = {
  key: 'site', title: 'Site', position: 10,
  readCapability: 'options.read', writeCapability: 'options.write', manageCapability: 'options.manage',
}
const context: FieldsContext = {
  principal: { id: 'administrator', capabilities: new Set(['options.manage']) },
  authorization: { assert: () => undefined, assertDefinitionMigration: () => ({ policyVersion: 'v1' }) },
}
const input = (operationId: string): D1OptionsPageMutationInput => ({
  operationId,
  prepareAuthority: async db => [db.prepare(sql`SELECT CASE WHEN EXISTS (SELECT 1 FROM authority WHERE active = 1)
    THEN 1 ELSE json_extract('authority changed', '$') END`)],
})

let worker: Miniflare | undefined
afterEach(async () => { await worker?.dispose(); worker = undefined })

async function fixture() {
  worker = new Miniflare({
    modules: true, d1Databases: ['DB'],
    script: 'export default { fetch() { return new Response(null); } }',
  })
  const db = createD1Client(await worker.getD1Database('DB'))
  const baseline = [
    `CREATE TABLE field_values (id TEXT PRIMARY KEY, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
      group_id TEXT NOT NULL, field_key TEXT NOT NULL, ordinal INTEGER NOT NULL, value_text TEXT, value_num REAL,
      value_bool INTEGER, value_date TEXT, ref_type TEXT, ref_id TEXT, ref_meta TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
    'CREATE TABLE field_groups (id TEXT PRIMARY KEY, key TEXT NOT NULL, definition TEXT, created_at TEXT, updated_at TEXT)',
    'CREATE TABLE authority (active INTEGER NOT NULL)',
    'INSERT INTO authority VALUES (1)',
  ]
  for (const statement of [...baseline, ...fieldsRecursiveEavForwardMigrationSql('d1'), ...fieldsRuntimeMigrationSql('d1')]) {
    await db.execute(sql.raw(statement))
  }
  return db
}

async function seed(db: D1Client) {
  const created = await prepareCreateOptionsPageD1(db, definition, context, input('create-site'))
  await db.batch(created.items)
  return created.result
}

describe('native Options Page definitions', () => {
  it('atomically creates and updates immutable revisions and replays the recorded page after later edits', async () => {
    const db = await fixture()
    const created = await seed(db)
    const update = await prepareUpdateOptionsPageD1(db, 'site', { title: 'Updated' }, 1, context, input('update-site'))
    expect(await resolveOptionsPages(db)).toEqual([created])
    await db.batch(update.items)
    expect(update.result).toMatchObject({ title: 'Updated', version: 2, active: true })
    const noOp = await prepareUpdateOptionsPageD1(db, 'site', { title: 'Updated' }, 2, context, input('no-change'))
    await db.batch(noOp.items)
    expect(noOp.result).toEqual(update.result)
    const after = await prepareUpdateOptionsPageD1(db, 'site', { title: 'Later' }, 2, context, input('later-edit'))
    await db.batch(after.items)
    const replays = await Promise.all([
      prepareCreateOptionsPageD1(db, definition, context, input('create-site')),
      prepareUpdateOptionsPageD1(db, 'site', { title: 'Updated' }, 1, context, input('update-site')),
      prepareUpdateOptionsPageD1(db, 'site', { title: 'Updated' }, 2, context, input('no-change')),
    ])
    for (const replay of replays) await db.batch(replay.items)
    expect(replays.map(replay => replay.result)).toEqual([created, update.result, noOp.result])
    expect(await db.execute(sql`SELECT revision FROM field_options_definition_versions ORDER BY revision`))
      .toEqual([{ revision: 1 }, { revision: 2 }, { revision: 3 }])
    expect(await resolveOptionsPages(db)).toEqual([after.result])
    await expect(prepareUpdateOptionsPageD1(db, 'site', { title: 'Altered' }, 1, context, input('update-site')))
      .rejects.toMatchObject({ code: 'operation-conflict' })
    await expect(prepareUpdateOptionsPageD1(db, 'site', { title: 'Altered' }, 1, context, input('old-version')))
      .rejects.toMatchObject({ code: 'stale-version' })
    const another = { ...context, principal: { ...context.principal!, id: 'another-admin' } }
    await expect(prepareCreateOptionsPageD1(db, definition, another, input('create-site')))
      .rejects.toMatchObject({ code: 'operation-conflict' })
  })

  it('validates the effective hierarchy and refuses immutable keys and invalid boundary input', async () => {
    const db = await fixture()
    await seed(db)
    const child = { ...definition, key: 'details', title: 'Details', parentKey: 'site' }
    const planned = await prepareCreateOptionsPageD1(db, child, context, input('child-site'))
    await db.batch(planned.items)
    await expect(prepareUpdateOptionsPageD1(db, 'site', { parentKey: 'details' }, 1, context, input('cycle')))
      .rejects.toMatchObject({ code: 'validation', detail: expect.stringContaining('cycle') })
    await expect(prepareCreateOptionsPageD1(db, { ...child, key: 'duplicate' }, context, input('duplicate-position')))
      .rejects.toMatchObject({ code: 'validation', detail: expect.stringContaining('sibling') })
    await expect(prepareUpdateOptionsPageD1(db, 'details', { parentKey: 'missing' }, 1, context, input('missing-parent')))
      .rejects.toMatchObject({ code: 'validation', detail: expect.stringContaining('parent') })
    const codePage = defineOptionsPage(definition)
    await expect(prepareCreateOptionsPageD1(db, definition, context, { ...input('code'), codePages: [codePage] }))
      .rejects.toMatchObject({ code: 'validation', detail: expect.stringContaining('owned by code') })
    await expect(prepareUpdateOptionsPageD1(db, 'site', {}, 1, context, { ...input('code-edit'), codePages: [codePage] }))
      .rejects.toMatchObject({ code: 'validation', detail: expect.stringContaining('owned by code') })
    const attemptedRename = { key: 'new-key', title: 'Edited' }
    await expect(prepareUpdateOptionsPageD1(db, 'site', attemptedRename, 1, context, input('rename')))
      .rejects.toMatchObject({ code: 'validation', field: 'key' })
    const invalidFlags = { ...definition, autoload: 'yes' } as unknown as OptionsPageDefinition
    await expect(prepareCreateOptionsPageD1(db, invalidFlags, context, input('invalid-flag')))
      .rejects.toMatchObject({ code: 'validation', field: 'autoload' })
    const moved = await prepareUpdateOptionsPageD1(db, 'details', { parentKey: undefined, position: 20 }, 1, context, input('move-root'))
    await db.batch(moved.items)
    expect(moved.result).not.toHaveProperty('parentKey')
    expect((await resolveOptionsPages(db)).find(page => page.key === 'details')).toEqual(moved.result)
    await expect(prepareUpdateOptionsPageD1(db, 'details', { position: 20 }, 1, context, input('move-root')))
      .rejects.toMatchObject({ code: 'operation-conflict' })
  })

  it('checks authority before store reads and current page capability before replay', async () => {
    const db = await fixture()
    await seed(db)
    const reads = vi.fn()
    const observed = {
      execute<Row extends Record<string, unknown>>(query: SQLWrapper) { reads(query); return db.execute<Row>(query) },
      prepare: db.prepare,
    }
    const denied: FieldsContext = { ...context, authorization: { ...context.authorization!, assert: () => { throw new Error('denied') } } }
    await expect(prepareCreateOptionsPageD1(observed, definition, denied, input('denied-create')))
      .rejects.toMatchObject({ code: 'access-denied' })
    await expect(prepareUpdateOptionsPageD1(observed, 'site', {}, 1, denied, input('denied-update')))
      .rejects.toMatchObject({ code: 'access-denied' })
    await expect(prepareUpdateOptionsPageD1(observed, 'site', {}, 1, context, { ...input('missing'), prepareAuthority: () => [] }))
      .rejects.toMatchObject({ code: 'capability-unavailable' })
    expect(reads).not.toHaveBeenCalled()
    const transferred = await prepareUpdateOptionsPageD1(db, 'site', { manageCapability: 'options.other' }, 1, context, input('transfer'))
    await db.batch(transferred.items)
    reads.mockClear()
    await expect(prepareCreateOptionsPageD1(observed, definition, context, input('create-site')))
      .rejects.toMatchObject({ code: 'access-denied' })
    expect(reads).toHaveBeenCalledTimes(1)
  })

  it('guards interleaved hierarchy, current revision and receipt changes and rolls back late failure', async () => {
    const db = await fixture()
    const left = await prepareCreateOptionsPageD1(db, definition, context, input('create-site'))
    const raced = await prepareCreateOptionsPageD1(db, { ...definition, key: 'rival' }, context, input('rival-site'))
    const failure = db.prepare(sql`SELECT json_extract('late failure', '$')`)
    await expect(db.batch([...left.items, failure])).rejects.toSatisfy(isD1BatchError)
    expect(await resolveOptionsPages(db)).toEqual([])
    expect(await db.execute(sql`SELECT operation_id FROM fields_operation_receipts`)).toEqual([])
    await db.batch(left.items)
    await expect(db.batch(raced.items)).rejects.toSatisfy(isD1BatchError)

    const changed = await prepareUpdateOptionsPageD1(db, 'site', { title: 'Changed' }, 1, context, input('update-site'))
    await expect(db.batch([...changed.items, failure])).rejects.toSatisfy(isD1BatchError)
    expect(await db.execute(sql`SELECT revision FROM field_options_definition_versions`)).toEqual([{ revision: 1 }])
    await db.execute(sql`UPDATE field_options_definition_versions SET definition = definition || ' ' WHERE options_key = 'site'`)
    await expect(db.batch(changed.items)).rejects.toSatisfy(isD1BatchError)
    await db.execute(sql`UPDATE field_options_definition_versions SET definition = trim(definition) WHERE options_key = 'site'`)
    await db.batch(changed.items)

    const replay = await prepareCreateOptionsPageD1(db, definition, context, input('create-site'))
    await db.execute(sql`UPDATE fields_operation_receipts SET result = result || ' ' WHERE operation_id = 'create-site'`)
    await expect(db.batch(replay.items)).rejects.toSatisfy(isD1BatchError)
    const refreshed = await prepareCreateOptionsPageD1(db, definition, context, input('create-site'))
    await db.execute(sql`UPDATE authority SET active = 0`)
    await expect(db.batch(refreshed.items)).rejects.toSatisfy(isD1BatchError)
    expect(await resolveOptionsPages(db)).toEqual([changed.result])
  })

  it('keeps unpublished options definitions out of hierarchy validation and fences publication drift', async () => {
    const db = await fixture()
    const stamp = '2026-12-02T05:00:00.000Z'
    const imported = { ...definition, key: 'imported' }
    const hash = await fieldsRequestHash(imported)
    await db.execute(sql`INSERT INTO fields_import_journal (import_id, host_session_id, manifest_hash, plan_hash, state,
      created_at, updated_at) VALUES ('options-import', 'session', 'manifest', 'plan', 'staged', ${stamp}, ${stamp})`)
    await db.execute(sql`INSERT INTO field_options_definitions (key, origin, version, active, current_revision, canonical_hash,
      definition, host_session_id, created_at, updated_at)
      VALUES (${imported.key}, 'import', 1, true, 1, ${hash}, ${JSON.stringify(imported)}, 'session', ${stamp}, ${stamp})`)
    await expect(prepareCreateOptionsPageD1(db, { ...definition, parentKey: imported.key }, context, input('hidden-parent')))
      .rejects.toMatchObject({ code: 'validation', detail: expect.stringContaining('parent') })
    await expect(prepareUpdateOptionsPageD1(db, imported.key, {}, 1, context, input('hidden-edit')))
      .rejects.toMatchObject({ code: 'not-found' })
    const pending = await prepareCreateOptionsPageD1(db, definition, context, input('create-site'))
    await db.execute(sql`UPDATE fields_import_journal SET state = 'published' WHERE import_id = 'options-import'`)
    await expect(db.batch(pending.items)).rejects.toSatisfy(isD1BatchError)
    await expect(prepareCreateOptionsPageD1(db, definition, context, input('create-site')))
      .rejects.toMatchObject({ code: 'validation', detail: expect.stringContaining('sibling') })
  })
})
