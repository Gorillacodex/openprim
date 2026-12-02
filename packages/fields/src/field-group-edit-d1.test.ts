import { createD1Client, isD1BatchError, type D1Client } from '@openprim/db/sqlite/d1'
import { sql, type SQLWrapper } from 'drizzle-orm'
import { Miniflare } from 'miniflare'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  applyFieldGroupChange,
  createFieldGroup,
  defineFinalFieldGroup,
  prepareApplyFieldGroupChangeD1,
  prepareCreateFieldGroupD1,
  previewFieldGroupChange,
  previewFieldGroupChangeD1,
  resolveFinalFieldGroups,
  type D1FieldGroupChangeDependencies,
  type FieldGroup,
  type FieldsContext,
} from './index.js'
import { fieldsMigrationSql, fieldsRecursiveEavForwardMigrationSql } from './migrate.js'
import { startPg } from './pg-harness.js'
import { fieldsRuntimeMigrationSql } from './revisions.js'
import { encodeFieldValueNodes } from './values.js'

const stamp = '2026-08-23T06:00:00.000Z'
const group: FieldGroup = {
  key: 'profile', title: 'Profile', active: true,
  location: [[{ parameter: 'entityType', operator: 'eq', value: 'content' }]],
  fields: [
    { key: 'title', name: 'title', label: 'Title', type: 'text', settings: {}, wrapper: { className: 'title-field' } },
    {
      key: 'items', name: 'items', label: 'Items', type: 'repeater',
      settings: { fields: [{ key: 'label', name: 'label', label: 'Label', type: 'text', settings: {} }] },
    },
  ],
}
const context: FieldsContext = {
  principal: { id: 'admin', capabilities: new Set(['fields.manage']) },
  authorization: {
    assert: () => undefined,
    assertDefinitionMigration: () => ({ policyVersion: 'definition-policy' }),
  },
}
const strategy = { kind: 'reject' } as const
const patch = { title: 'Revised profile' }
const deps: D1FieldGroupChangeDependencies = {
  async prepareAuthority(db, key) {
    expect(key).toBe(group.key)
    return [db.prepare(sql`SELECT CASE WHEN EXISTS (SELECT 1 FROM authority WHERE active = 1)
      THEN 1 ELSE json_extract('authority drift', '$') END`)]
  },
}
const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { await Promise.all(cleanup.splice(0).map(close => close())) })

async function d1Fixture() {
  const worker = new Miniflare({
    modules: true, d1Databases: ['DB'],
    script: 'export default { fetch() { return new Response(null); } }',
  })
  cleanup.push(() => worker.dispose())
  const db = createD1Client(await worker.getD1Database('DB'))
  const base = [
    `CREATE TABLE field_values (id TEXT PRIMARY KEY, entity_type TEXT NOT NULL, entity_id TEXT NOT NULL,
      group_id TEXT NOT NULL, field_key TEXT NOT NULL, ordinal INTEGER NOT NULL, value_text TEXT, value_num REAL,
      value_bool INTEGER, value_date TEXT, ref_type TEXT, ref_id TEXT, ref_meta TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`,
    'CREATE TABLE field_groups (id TEXT PRIMARY KEY, key TEXT NOT NULL, definition TEXT, created_at TEXT, updated_at TEXT)',
    'CREATE TABLE authority (active INTEGER NOT NULL)',
    'INSERT INTO authority VALUES (1)',
  ]
  for (const statement of [...base, ...fieldsRecursiveEavForwardMigrationSql('d1'), ...fieldsRuntimeMigrationSql('d1')]) {
    await db.execute(sql.raw(statement))
  }
  const creation = await prepareCreateFieldGroupD1(db, group, context, {
    operationId: 'create-group',
    prepareAuthority: prepare => [prepare.prepare(sql`SELECT 1 FROM authority WHERE active = 1`)],
  })
  await db.batch(creation.items)
  await seedCorpus(db)
  return db
}

async function postgresFixture() {
  const pg = await startPg()
  cleanup.push(pg.stop)
  const baseline = fieldsMigrationSql().split(';').map(statement => statement.trim()).filter(Boolean)
  for (const statement of [...baseline, ...fieldsRecursiveEavForwardMigrationSql('postgres'), ...fieldsRuntimeMigrationSql('postgres')]) {
    await pg.db.execute(sql.raw(statement))
  }
  await pg.db.transaction(tx => createFieldGroup(tx, group, context, { operationId: 'create-group' }))
  await seedCorpus(pg.db)
  return pg.db
}

async function seedCorpus(db: { execute(query: ReturnType<typeof sql>): Promise<unknown> }) {
  const ids = new Map<string, string>()
  for (const row of encodeFieldValueNodes(group, { title: 'Stored title', items: [{ rowId: 'row-a', values: { label: 'Nested label' } }] }, {
    entityType: 'content', entityId: 'entry-a', definitionRevision: 1,
    nodeIdForPath(path) {
      let id = ids.get(path)
      if (!id) {
        id = crypto.randomUUID()
        ids.set(path, id)
      }
      return id
    },
  })) {
    await db.execute(sql`INSERT INTO field_value_nodes
      (node_id,entity_type,entity_id,group_key,definition_revision,field_key,path,parent_node_id,row_id,layout_key,node_kind,ordinal,
        is_null,value_text,value_number,value_boolean,value_date_time,value_ref,value_json,created_at,updated_at)
      VALUES (${row.nodeId},${row.entityType},${row.entityId},${row.groupKey},${row.definitionRevision},${row.fieldKey},${row.path},
        ${row.parentNodeId},${row.rowId},${row.layoutKey},${row.nodeKind},${row.ordinal},${row.isNull},${row.valueText},
        ${row.valueNumber},${row.valueBoolean},${row.valueDateTime},${row.valueRef},${row.valueJson},${stamp},${stamp})`)
  }
  await db.execute(sql`INSERT INTO field_revisions
    (id,entity_type,entity_id,parent_revision_id,kind,definition_versions,"values",block_document,created_at,created_by,source_version)
    VALUES (${crypto.randomUUID()}, 'content', 'entry-a', 'parent-a', 'revision', '{"profile":1}',
      '{"profile":{"title":"Previous title"}}', NULL, ${stamp}, 'admin', 'v1'),
      (${crypto.randomUUID()}, 'content', 'unrelated', 'parent-b', 'revision', '{"profile_old":1}',
      '{}', '[{"groupKey":"profile_old"}]', ${stamp}, 'admin', 'v1')`)
  await db.execute(sql`INSERT INTO field_block_documents
    (entity_type,entity_id,version,document,definition_versions,parent_revision_id,updated_by,updated_at)
    VALUES ('content', 'entry-a', 1, '{"children":[{"groupKey":"profile","values":{"title":"Nested title"}}]}', '{}', 'parent-a', 'admin', ${stamp})`)
  await db.execute(sql`INSERT INTO field_reusable_blocks (id,version,document,definition_versions,updated_by,updated_at)
    VALUES ('reusable-a', 1, '[]', '{"group:profile":1}', 'admin', ${stamp})`)
}

describe('native compatible field-group edit', () => {
  it('matches callback behavior and preserves existing node, history, and document rows', async () => {
    const db = await d1Fixture()
    const pg = await postgresFixture()
    const readCorpus = () => Promise.all([
      db.execute(sql`SELECT * FROM field_value_nodes`),
      db.execute(sql`SELECT * FROM field_revisions WHERE entity_id = 'entry-a'`),
      db.execute(sql`SELECT * FROM field_block_documents`),
      db.execute(sql`SELECT * FROM field_reusable_blocks`),
    ])
    const before = await readCorpus()
    const preview = await previewFieldGroupChangeD1(db, group.key, 1, patch, strategy, context)
    const callback = await previewFieldGroupChange(pg, group.key, 1, patch, strategy, context)
    expect(preview.affectedCounts).toEqual({ nodes: 4, entities: 1, revisions: 1, documents: 2 })
    expect(preview.affectedCounts).toEqual(callback.affectedCounts)
    expect(preview.incompatibilities).toEqual([])
    const malformed = { title: 1 as never }
    await expect(previewFieldGroupChangeD1(db, group.key, 1, malformed, strategy, context))
      .rejects.toMatchObject({ code: 'validation', field: 'definition.title' })
    await expect(previewFieldGroupChange(pg, group.key, 1, malformed, strategy, context))
      .rejects.toMatchObject({ code: 'validation', field: 'definition.title' })
    const prepared = await prepareApplyFieldGroupChangeD1(db, preview.token, strategy, 'group:edit', context, deps)
    expect((await resolveFinalFieldGroups(db))[0]).toMatchObject({ title: group.title, version: 1 })
    await db.execute(sql`UPDATE field_revisions SET block_document = '[{"groupKey":"another_group"}]' WHERE entity_id = 'unrelated'`)
    await db.batch(prepared.items)
    expect(await readCorpus()).toEqual(before)
    const result = await pg.transaction(tx => applyFieldGroupChange(tx, callback.token, strategy, 'group:edit', context))
    expect(prepared.result).toEqual(result)
    expect(prepared.result).toMatchObject({ title: patch.title, version: 2, revision: 2 })
  })

  it('retains incompatible stored values and historical pins through removal and deactivation', async () => {
    const db = await d1Fixture()
    const pg = await postgresFixture()
    const evidence = () => Promise.all([
      db.execute(sql`SELECT * FROM field_value_nodes ORDER BY node_id`),
      db.execute(sql`SELECT * FROM field_revisions ORDER BY id`),
      db.execute(sql`SELECT * FROM field_block_documents ORDER BY entity_id`),
      db.execute(sql`SELECT * FROM field_reusable_blocks ORDER BY id`),
    ])
    const original = await evidence()
    const retain = { kind: 'retainValues' } as const
    const remove = { fields: [] }
    const preview = await previewFieldGroupChangeD1(db, group.key, 1, remove, retain, context)
    expect(preview.incompatibilities).toEqual(expect.arrayContaining([expect.stringMatching(/^removed:/)]))
    const plan = await prepareApplyFieldGroupChangeD1(db, preview.token, retain, 'group:retain', context, deps)
    await db.batch(plan.items)
    const pgPreview = await previewFieldGroupChange(pg, group.key, 1, remove, retain, context)
    const pgResult = await pg.transaction(tx => applyFieldGroupChange(tx, pgPreview.token, retain, 'group:retain', context))
    expect(plan.result).toEqual(pgResult)
    expect(plan.result).toMatchObject({ active: true, fields: [], version: 2, revision: 2 })

    const deactivate = { kind: 'deactivate' } as const
    const inactive = await previewFieldGroupChangeD1(db, group.key, 2, { active: true }, deactivate, context)
    expect(inactive.incompatibilities).toEqual(['deactivate-with-data'])
    const change = await prepareApplyFieldGroupChangeD1(db, inactive.token, deactivate, 'group:deactivate', context, deps)
    await db.batch(change.items)
    const replay = await prepareApplyFieldGroupChangeD1(db, inactive.token, deactivate, 'group:deactivate', context, deps)
    await db.batch(replay.items)
    expect(replay.result).toEqual(change.result)
    expect(change.result).toMatchObject({ active: false, version: 3, revision: 3 })
    expect(await db.execute(sql`SELECT revision FROM field_definition_versions WHERE group_key = ${group.key} ORDER BY revision`))
      .toEqual([{ revision: 1 }, { revision: 2 }, { revision: 3 }])
    expect(await evidence()).toEqual(original)
  })

  it('guards membership changes, value drift, and current immutable revision evidence', async () => {
    const db = await d1Fixture()
    const preview = await previewFieldGroupChangeD1(db, group.key, 1, patch, strategy, context)
    await db.execute(sql`UPDATE field_value_nodes SET value_text = 'New value' WHERE group_key = ${group.key} AND field_key = 'title'`)
    await expect(prepareApplyFieldGroupChangeD1(db, preview.token, strategy, 'stale-preview', context, deps))
      .rejects.toMatchObject({ code: 'corpus-drift' })
    const current = await previewFieldGroupChangeD1(db, group.key, 1, patch, strategy, context)
    const prepared = await prepareApplyFieldGroupChangeD1(db, current.token, strategy, 'stale-batch', context, deps)
    await db.execute(sql`UPDATE field_revisions SET block_document = '[{"groupKey":"profile"}]' WHERE entity_id = 'unrelated'`)
    await expect(db.batch(prepared.items)).rejects.toSatisfy(isD1BatchError)

    const former = await previewFieldGroupChangeD1(db, group.key, 1, patch, strategy, context)
    const another = await prepareApplyFieldGroupChangeD1(db, former.token, strategy, 'stale-immutable', context, deps)
    await db.execute(sql`DELETE FROM field_definition_versions WHERE group_key = ${group.key} AND revision = 1`)
    await expect(db.batch(another.items)).rejects.toSatisfy(isD1BatchError)
    expect((await resolveFinalFieldGroups(db))[0]).toMatchObject({ title: group.title, version: 1 })
  })

  it('checks authority before evidence and rejects ownership and incompatible changes', async () => {
    const db = await d1Fixture()
    const reserved = { ...deps, codeGroups: [defineFinalFieldGroup(group)] }
    const observe = vi.fn()
    const observed: Pick<D1Client, 'execute' | 'prepare'> = {
      execute<Row extends Record<string, unknown>>(statement: SQLWrapper) {
        observe(statement)
        return db.execute<Row>(statement)
      },
      prepare: db.prepare,
    }
    await expect(previewFieldGroupChangeD1(observed, group.key, 1, patch, strategy, context, reserved))
      .rejects.toMatchObject({ code: 'validation', detail: expect.stringContaining('code-owned') })
    expect(observe).not.toHaveBeenCalled()
    const preview = await previewFieldGroupChangeD1(db, group.key, 1, patch, strategy, context)
    await expect(prepareApplyFieldGroupChangeD1(observed, preview.token, strategy, 'denied', context, {
      ...deps, prepareAuthority: () => [],
    })).rejects.toMatchObject({ code: 'capability-unavailable' })
    expect(observe).not.toHaveBeenCalled()
    await expect(prepareApplyFieldGroupChangeD1(observed, preview.token, strategy, 'code-key', context, reserved))
      .rejects.toMatchObject({ code: 'validation', detail: expect.stringContaining('code-owned') })
    expect(observe).not.toHaveBeenCalled()

    const incompatible = await previewFieldGroupChangeD1(db, group.key, 1, { fields: [] }, strategy, context)
    expect(incompatible.incompatibilities).toContain('removed:["title"]')
    await expect(prepareApplyFieldGroupChangeD1(db, incompatible.token, strategy, 'incompatible', context, deps))
      .rejects.toMatchObject({ code: 'validation', detail: expect.stringContaining('incompatible') })
  })

  it('rolls back late batch failure and fences exact replay, racing claims, and revocation', async () => {
    const db = await d1Fixture()
    const preview = await previewFieldGroupChangeD1(db, group.key, 1, patch, strategy, context)
    const plan = () => prepareApplyFieldGroupChangeD1(db, preview.token, strategy, 'same-edit', context, deps)
    const first = await plan()
    const raced = await plan()
    await expect(db.batch([...first.items, db.prepare(sql`SELECT json_extract('late batch failure', '$')`)]))
      .rejects.toSatisfy(isD1BatchError)
    expect(await db.execute(sql`SELECT operation_id FROM fields_operation_receipts WHERE operation_id = 'same-edit'`)).toEqual([])
    expect(await db.execute(sql`SELECT revision FROM field_definition_versions ORDER BY revision`)).toEqual([{ revision: 1 }])
    await db.batch(first.items)
    await expect(db.batch(raced.items)).rejects.toSatisfy(isD1BatchError)
    const replay = await plan()
    expect(replay.result).toEqual(first.result)
    await db.batch(replay.items)
    await db.execute(sql`UPDATE fields_operation_receipts SET result = result || ' ' WHERE operation_id = 'same-edit'`)
    await expect(db.batch(replay.items)).rejects.toSatisfy(isD1BatchError)
    const currentReplay = await plan()
    await db.execute(sql`UPDATE authority SET active = 0`)
    await expect(db.batch(currentReplay.items)).rejects.toSatisfy(isD1BatchError)
    expect(await db.execute(sql`SELECT revision FROM field_definition_versions ORDER BY revision`))
      .toEqual([{ revision: 1 }, { revision: 2 }])
  })

  it('guards exact large JSON documents and splits accumulated evidence across D1 bindings', async () => {
    const db = await d1Fixture()
    const escaped = JSON.stringify([{ groupKey: 'profile', body: 'a"'.repeat(250_000) }])
    await db.execute(sql`UPDATE field_block_documents SET document = ${escaped} WHERE entity_id = 'entry-a'`)
    const wide = JSON.stringify([{ groupKey: 'profile', body: 'b'.repeat(510_000) }])
    for (const id of ['wide-one', 'wide-two']) {
      await db.execute(sql`INSERT INTO field_reusable_blocks (id,version,document,definition_versions,updated_by,updated_at)
        VALUES (${id}, 1, ${wide}, '{}', 'admin', ${stamp})`)
    }
    const preview = await previewFieldGroupChangeD1(db, group.key, 1, patch, strategy, context)
    expect(preview.affectedCounts.documents).toBe(4)
    const prepare = () => prepareApplyFieldGroupChangeD1(db, preview.token, strategy, 'wide-edit', context, deps)
    const stale = await prepare()
    await db.execute(sql`UPDATE field_reusable_blocks SET document = document || ' ' WHERE id = 'wide-two'`)
    await expect(db.batch(stale.items)).rejects.toSatisfy(isD1BatchError)
    await db.execute(sql`UPDATE field_reusable_blocks SET document = ${wide} WHERE id = 'wide-two'`)
    const current = await prepare()
    await db.batch(current.items)
    expect(current.result).toMatchObject({ title: patch.title, revision: 2 })
  })
})
