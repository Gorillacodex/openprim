import { PGlite } from '@electric-sql/pglite'
import { asc, eq, not, or, sql } from 'drizzle-orm'
import { bigint, boolean, customType, date, integer, numeric, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { withTransactionIdentity } from './index.js'
import {
  anyOf,
  insertMany,
  isSetBasedError,
  SetBasedError,
  tuplesIn,
  upsertMany,
  type ArrayElementType,
  type SetBasedHandle,
  type SetValue,
} from './set-based.js'

const stock = pgTable('stock', {
  warehouse: text('warehouse').notNull(),
  sku: text('sku').notNull(),
  quantity: integer('quantity').notNull().default(0),
  note: text('note'),
}, (table) => [primaryKey({ columns: [table.warehouse, table.sku] })])

const readings = pgTable('readings', {
  id: bigint('id', { mode: 'bigint' }).primaryKey(),
  at: timestamp('at', { withTimezone: true, mode: 'date' }),
  local: timestamp('local', { mode: 'date' }),
  day: date('day', { mode: 'date' }),
  ok: boolean('ok'),
  ref: uuid('ref'),
  amount: numeric('amount'),
  rank: integer('rank'),
})

const bytes = customType<{ data: Uint8Array }>({ dataType: () => 'bytea' })
const blobs = pgTable('blobs', { hash: bytes('hash').primaryKey(), label: text('label') })
const prices = pgTable('prices', { amount: numeric('amount').primaryKey(), label: text('label') })
const nextCode = vi.fn(() => `code-${nextCode.mock.calls.length}`)
const coded = pgTable('coded', { code: text('code').primaryKey().$defaultFn(nextCode), label: text('label') })
const cased = pgTable('cased', { itemId: text().primaryKey(), displayName: text() })
const slots = pgTable('slots', { id: integer('id').primaryKey().generatedAlwaysAsIdentity(), name: text('name').notNull(), closed: boolean('closed').notNull() })

const sent: { query: string; params: unknown[] }[] = []
const logger = { logQuery: (query: string, params: unknown[]) => { sent.push({ query, params }) } }
const client = new PGlite()
const db = withTransactionIdentity(drizzle(client, { logger }))

beforeAll(async () => {
  await client.exec(`
    create table stock (warehouse text not null, sku text not null, quantity integer not null default 0, note text, primary key (warehouse, sku));
    create table readings (id bigint primary key, at timestamptz unique, local timestamp, day date, ok boolean, ref uuid, amount numeric, rank integer);
    create table blobs (hash bytea primary key, label text);
    create table prices (amount numeric primary key, label text);
    create table coded (code text primary key, label text);
    create table cased (item_id text primary key, display_name text);
    create table slots (id integer primary key generated always as identity, name text not null, closed boolean not null);
    create unique index slots_open_name on slots (name) where not closed;
  `)
})
beforeEach(async () => {
  await client.exec('truncate stock, readings, blobs, prices, coded, cased, slots')
  sent.length = 0
})
afterAll(() => client.close())

const items = (count: number, from = 0) => Array.from({ length: count }, (_, index) => ({ warehouse: 'north', sku: `sku-${from + index}`, quantity: index }))
const skus = (rows: readonly { sku: string }[]) => rows.map((row) => row.sku).sort()
const invalid = expect.objectContaining({ code: 'set-based', reason: 'invalid-input' })
const paramCounts = () => sent.map((statement) => statement.params.length)

describe('anyOf', () => {
  it('sends one statement with one bound parameter for 1 value and for 1000', async () => {
    await insertMany(db, stock, items(1000))
    sent.length = 0
    const one = await db.select().from(stock).where(anyOf(stock.sku, ['sku-7']))
    const all = await db.select().from(stock).where(anyOf(stock.sku, items(1000).map((item) => item.sku)))
    expect(skus(one)).toEqual(['sku-7'])
    expect(all).toHaveLength(1000)
    expect(paramCounts()).toEqual([1, 1])
    expect(sent[1]!.query).toBe(sent[0]!.query)
    expect(sent[0]!.query).toContain('= any($1::text[])')
  })

  it('matches nothing for an empty set, and leaves the rest of the condition alone', async () => {
    await insertMany(db, stock, items(3))
    expect(await db.select().from(stock).where(anyOf(stock.sku, []))).toEqual([])
    expect(await db.select().from(stock).where(or(anyOf(stock.sku, []), eq(stock.sku, 'sku-1')))).toHaveLength(1)
    expect(await db.select().from(stock).where(not(anyOf(stock.sku, [])))).toHaveLength(3)
  })

  it('keeps quotes, backslashes, commas, braces, blanks and the word NULL as plain text', async () => {
    const awkward = ["it's", 'say "hi"', 'back\\slash', '\\"', 'a,b', '{c}', '', ' ', 'NULL', 'line\nbreak', '\u05e9\u05dc\u05d5\u05dd', "'); drop table stock; --"]
    await insertMany(db, stock, [...awkward, 'other'].map((sku) => ({ warehouse: 'north', sku })))
    expect(skus(await db.select().from(stock).where(anyOf(stock.sku, awkward)))).toEqual([...awkward].sort())
    expect(skus(await db.select().from(stock).where(anyOf(stock.sku, ['a', 'b', 'c'])))).toEqual([])
  })

  it('compares bigints, dates, booleans, uuids, numerics and integers in their own type', async () => {
    const at = new Date('2024-03-01T22:30:00.123Z')
    const ref = '3f0c6a52-8c1e-4b0e-9d55-0a1b2c3d4e5f'
    const wanted = { id: 9007199254740993n, at, local: at, day: at, ok: true, ref, amount: '10.50', rank: -4 }
    const other = { id: 9007199254740992n, at: new Date(0), local: new Date(0), day: new Date(0), ok: false, ref: '00000000-0000-4000-8000-000000000000', amount: '3', rank: 4 }
    await insertMany(db, readings, [wanted, other])
    const cases: [Parameters<typeof anyOf>[0], SetValue, ArrayElementType][] = [
      [readings.id, 9007199254740993n, 'bigint'],
      [readings.at, at, 'timestamptz'],
      [readings.local, at, 'timestamp'],
      [readings.day, at, 'date'],
      [readings.ok, true, 'boolean'],
      [readings.ref, ref, 'uuid'],
      [readings.amount, 10.5, 'numeric'],
      [readings.rank, -4, 'integer'],
      [readings.rank, -4, 'smallint'],
    ]
    for (const [column, value, type] of cases) {
      const found = await db.select({ id: readings.id }).from(readings).where(anyOf(column, [value], type))
      expect(found, type).toEqual([{ id: wanted.id }])
    }
  })

  it.each([
    ['null', [null]],
    ['undefined', ['a', undefined]],
    ['a hole', Array(1)],
    ['NaN', [Number.NaN]],
    ['Infinity', [Number.POSITIVE_INFINITY]],
    ['an integer that has lost digits', [2 ** 53]],
    ['an invalid date', [new Date('nope')]],
    ['an object', [{ id: 1 }]],
    ['a nested array', [['a']]],
    ['a string instead of a list', 'abc'],
  ])('rejects %s', (_label, values) => {
    expect(() => anyOf(stock.sku, values as SetValue[])).toThrowError(invalid)
    expect(() => tuplesIn([stock.warehouse, stock.sku], [values as SetValue[], values as SetValue[]])).toThrowError(invalid)
  })

  it('writes only a listed element type into the statement, also for an empty set', () => {
    for (const type of ['text[]); drop table stock; --', 'TEXT', 'toString', null]) {
      expect(() => anyOf(stock.sku, ['a'], type as ArrayElementType)).toThrowError(invalid)
      expect(() => anyOf(stock.sku, [], type as ArrayElementType)).toThrowError(invalid)
    }
  })
})

describe('tuplesIn', () => {
  it('matches whole tuples, not every combination, with one bound parameter per column', async () => {
    await insertMany(db, stock, [
      { warehouse: 'north', sku: 'a' }, { warehouse: 'north', sku: 'b' },
      { warehouse: 'south', sku: 'a' }, { warehouse: 'south', sku: 'b' },
    ])
    sent.length = 0
    const found = await db.select().from(stock).where(tuplesIn([stock.warehouse, stock.sku], [['north', 'south'], ['a', 'b']]))
    expect(found.map((row) => `${row.warehouse}/${row.sku}`).sort()).toEqual(['north/a', 'south/b'])
    expect(paramCounts()).toEqual([2])
  })

  it('takes an element type per column', async () => {
    await insertMany(db, readings, [{ id: 1n, rank: 1 }, { id: 2n, rank: 1 }])
    const found = await db.select({ id: readings.id }).from(readings).where(tuplesIn([readings.id, readings.rank], [[1n, 2n], [1, 2]], ['bigint', 'integer']))
    expect(found).toEqual([{ id: 1n }])
  })

  it('matches nothing for no tuples', async () => {
    await insertMany(db, stock, items(2))
    expect(await db.select().from(stock).where(tuplesIn([stock.warehouse, stock.sku], [[], []]))).toEqual([])
  })

  it('rejects lists that do not line up', () => {
    const pair = [stock.warehouse, stock.sku]
    expect(() => tuplesIn(pair, [['north', 'south'], ['a']])).toThrowError(invalid)
    expect(() => tuplesIn(pair, [['north'], []])).toThrowError(invalid)
    expect(() => tuplesIn(pair, [['north']])).toThrowError(invalid)
    expect(() => tuplesIn(pair, [['north'], ['a']], ['text'])).toThrowError(invalid)
    expect(() => tuplesIn([stock.sku], [['a']])).toThrowError(invalid)
    expect(() => tuplesIn([], [])).toThrowError(invalid)
  })
})

describe('insertMany', () => {
  it('sends one statement for 1 row and for 1000, and returns the rows written', async () => {
    expect(await insertMany(db, stock, items(1))).toBe(1)
    expect(await insertMany(db, stock, items(1000, 1))).toBe(1000)
    expect(sent).toHaveLength(2)
    expect(await db.$count(stock)).toBe(1001)
  })

  it('sends nothing for an empty list', async () => {
    expect(await insertMany(db, stock, [])).toBe(0)
    expect(sent).toEqual([])
  })

  it('splits a set over the protocol limit', async () => {
    const rows = items(22_000)
    expect(await insertMany(db, stock, rows)).toBe(22_000)
    expect(paramCounts()).toEqual([32_766, 32_766, 468])
    expect(await db.$count(stock)).toBe(22_000)
  })

  it('cuts at maxParams, counting only what the rows bind', async () => {
    expect(await insertMany(db, stock, items(7), { maxParams: 9 })).toBe(7)
    expect(paramCounts()).toEqual([9, 9, 3])
    sent.length = 0
    expect(await insertMany(db, stock, items(4, 7).map(({ warehouse, sku }) => ({ warehouse, sku })), { maxParams: 4 })).toBe(4)
    expect(paramCounts()).toEqual([4, 4])
  })

  it('counts the parameters of values written as SQL, and only the statement that holds them gets shorter', async () => {
    const heavy = { warehouse: 'north', sku: sql`concat(${'x'}::text, ${'y'}::text, ${'z'}::text)` }
    const light = items(6).map(({ warehouse, sku }) => ({ warehouse, sku }))
    expect(await insertMany(db, stock, [heavy, ...light], { maxParams: 6 })).toBe(7)
    expect(paramCounts()).toEqual([6, 6, 4])
    expect(await db.select().from(stock).where(eq(stock.sku, 'xyz'))).toHaveLength(1)
  })

  it('counts values made by a default function, which runs once to count a row and once to send it', async () => {
    nextCode.mockClear()
    expect(await insertMany(db, coded, items(6).map(({ sku }) => ({ label: sku })), { maxParams: 6 })).toBe(6)
    expect(paramCounts()).toEqual([6, 6])
    expect(nextCode).toHaveBeenCalledTimes(12)
  })

  it('refuses a row that cannot fit, before anything is written', async () => {
    const wide = { warehouse: 'north', sku: sql`concat(${'x'}::text, ${'y'}::text)` }
    await expect(insertMany(db, stock, [{ warehouse: 'north', sku: 'a' }, { warehouse: 'north', sku: 'b' }, wide], { maxParams: 2 }))
      .rejects.toEqual(expect.objectContaining({ code: 'set-based', reason: 'row-too-large' }))
    expect(sent).toEqual([])
  })

  it.each([0, -1, 1.5, 65_536, Number.NaN, '10'])('rejects maxParams %s, also for an empty list', async (maxParams) => {
    await expect(insertMany(db, stock, [], { maxParams: maxParams as number })).rejects.toEqual(invalid)
  })

  it('rejects rows that are not a list of objects', async () => {
    for (const rows of [undefined, { warehouse: 'north', sku: 'a' }, [null], ['a'], Array(1)]) {
      await expect(insertMany(db, stock, rows as never)).rejects.toEqual(invalid)
    }
    expect(sent).toEqual([])
  })

  it('is all or nothing inside a transaction, and counts through its handle', async () => {
    expect(await db.transaction((tx) => insertMany(tx, stock, items(5), { maxParams: 6 }))).toBe(5)
    await expect(db.transaction((tx) => insertMany(tx, stock, [...items(2, 5), ...items(1)], { maxParams: 6 }))).rejects.toThrow()
    expect(await db.$count(stock)).toBe(5)
  })

  it('keeps the chunks already sent when no transaction holds them', async () => {
    await insertMany(db, stock, items(1))
    await expect(insertMany(db, stock, [...items(2, 1), ...items(1)], { maxParams: 6 })).rejects.toThrow()
    expect(await db.$count(stock)).toBe(3)
  })

  it('does not report a count the driver did not give', async () => {
    const handle = { insert: () => ({ values: () => ({ toSQL: () => ({ params: [] }), then: (resolve: (value: unknown) => void) => { resolve({ rows: [] }) } }) }) } as unknown as SetBasedHandle
    await expect(insertMany(handle, stock, items(1))).rejects.toEqual(expect.objectContaining({ code: 'set-based', reason: 'unknown-row-count' }))
  })
})

describe('upsertMany', () => {
  const target = [stock.warehouse, stock.sku]

  it('inserts new rows, updates the listed columns of existing ones and returns both', async () => {
    await insertMany(db, stock, [{ warehouse: 'north', sku: 'sku-0', quantity: 50, note: 'kept' }])
    sent.length = 0
    const rows = items(3).map((row) => ({ ...row, quantity: row.quantity + 1, note: 'new' }))
    expect(await upsertMany(db, stock, rows, { target, set: ['quantity'] })).toBe(3)
    expect(sent).toHaveLength(1)
    expect(await db.select().from(stock).orderBy(asc(stock.sku))).toEqual([
      { warehouse: 'north', sku: 'sku-0', quantity: 1, note: 'kept' },
      { warehouse: 'north', sku: 'sku-1', quantity: 2, note: 'new' },
      { warehouse: 'north', sku: 'sku-2', quantity: 3, note: 'new' },
    ])
  })

  it('sets a listed column that a row leaves out to its default', async () => {
    await insertMany(db, stock, [{ warehouse: 'north', sku: 'a', quantity: 50, note: 'old' }])
    expect(await upsertMany(db, stock, [{ warehouse: 'north', sku: 'a' }], { target, set: ['quantity', 'note'] })).toBe(1)
    expect(await db.select().from(stock)).toEqual([{ warehouse: 'north', sku: 'a', quantity: 0, note: null }])
  })

  it('sends one statement for 1 row and for 1000, and nothing for none', async () => {
    expect(await upsertMany(db, stock, items(1), { target, set: ['quantity'] })).toBe(1)
    expect(await upsertMany(db, stock, items(1000), { target, set: ['quantity'] })).toBe(1000)
    expect(await upsertMany(db, stock, [], { target, set: ['quantity'] })).toBe(0)
    expect(sent).toHaveLength(2)
  })

  it('takes a Drizzle update set, whose parameters count in every statement', async () => {
    await insertMany(db, stock, items(4).map((row) => ({ ...row, quantity: 10 })))
    sent.length = 0
    const set = { quantity: sql`${stock.quantity} + excluded.quantity`, note: 'restocked' }
    expect(await upsertMany(db, stock, items(4), { target, set, maxParams: 7 })).toBe(4)
    expect(paramCounts()).toEqual([7, 7])
    expect((await db.select().from(stock).orderBy(asc(stock.sku))).map((row) => [row.quantity, row.note]))
      .toEqual([[10, 'restocked'], [11, 'restocked'], [12, 'restocked'], [13, 'restocked']])
  })

  it('follows the column casing of the handle', async () => {
    const snake = drizzle(client, { casing: 'snake_case' })
    await insertMany(snake, cased, [{ itemId: 'a', displayName: 'old' }])
    expect(await upsertMany(snake, cased, [{ itemId: 'a', displayName: 'new' }], { target: cased.itemId, set: ['displayName'] })).toBe(1)
    expect(await snake.select().from(cased)).toEqual([{ itemId: 'a', displayName: 'new' }])
  })

  it('supports a partial unique index and counts only the rows it wrote', async () => {
    const rows = [{ name: 'a', closed: false }, { name: 'b', closed: false }]
    await insertMany(db, slots, [{ name: 'a', closed: true }, ...rows])
    const options = { target: slots.name, targetWhere: sql`not ${slots.closed}`, set: { closed: true } }
    expect(await upsertMany(db, slots, rows, { ...options, setWhere: eq(slots.name, 'b') })).toBe(1)
    expect(await db.select({ name: slots.name }).from(slots).where(eq(slots.closed, false))).toEqual([{ name: 'a' }])
  })

  it('refuses rows with one target even if a partial index would hold only one of them', async () => {
    const rows = [{ name: 'a', closed: true }, { name: 'a', closed: false }]
    const options = { target: slots.name, targetWhere: sql`not ${slots.closed}`, set: { closed: true } }
    await expect(upsertMany(db, slots, rows, options)).rejects.toEqual(expect.objectContaining({ reason: 'duplicate-target' }))
    expect(sent).toEqual([])
  })

  it('refuses two rows with one conflict target, also when they would be in different statements', async () => {
    const rows = [...items(4), { warehouse: 'north', sku: 'sku-1', quantity: 9 }]
    const failure = upsertMany(db, stock, rows, { target, set: ['quantity'], maxParams: 6 })
    await expect(failure).rejects.toEqual(expect.objectContaining({ code: 'set-based', reason: 'duplicate-target' }))
    await expect(failure).rejects.toThrow(/rows 1 and 4/)
    await expect(failure).rejects.not.toThrow(/sku-1/)
    expect(sent).toEqual([])
  })

  it('compares targets as the values sent, not as JavaScript objects', async () => {
    const at = '2024-03-01T22:30:00.123Z'
    await expect(upsertMany(db, readings, [{ id: 1n, at: new Date(at) }, { id: 2n, at: new Date(at) }], { target: readings.at, set: ['ok'] }))
      .rejects.toEqual(expect.objectContaining({ reason: 'duplicate-target' }))
    await expect(upsertMany(db, readings, [{ id: 1n }, { id: 1n }], { target: readings.id, set: ['ok'] }))
      .rejects.toEqual(expect.objectContaining({ reason: 'duplicate-target' }))
  })

  it('does not take different targets for the same one', async () => {
    const pairs = [{ warehouse: 'a', sku: 'b,c' }, { warehouse: 'a,b', sku: 'c' }, { warehouse: 'a","b', sku: 'c' }]
    expect(await upsertMany(db, stock, pairs, { target, set: ['quantity'] })).toBe(3)
    // As text, both of these bytes are the same replacement character.
    const hashes = [{ hash: Buffer.from([0xff]) }, { hash: Buffer.from([0xfe]) }]
    expect(await upsertMany(db, blobs, hashes, { target: blobs.hash, set: ['label'] })).toBe(2)
  })

  it('leaves null and SQL targets to Postgres', async () => {
    const rows = [{ id: 1n, at: null }, { id: 2n, at: null }, { id: 3n, at: sql`now()` }, { id: 4n, at: sql`now() + interval '1 day'` }]
    expect(await upsertMany(db, readings, rows, { target: readings.at, set: ['ok'] })).toBe(4)
  })

  it('leaves targets only the database can compare to Postgres', async () => {
    await expect(upsertMany(db, prices, [{ amount: '1' }, { amount: '1.0' }], { target: prices.amount, set: ['label'] }))
      .rejects.toMatchObject({ cause: { code: '21000' } })
  })

  it('rejects a target or set that does not name columns of the table', async () => {
    const attempts = [
      { target: [], set: ['quantity'] },
      { target: undefined, set: ['quantity'] },
      { target: [stock.sku, blobs.hash], set: ['quantity'] },
      { target, set: [] },
      { target, set: {} },
      { target, set: undefined },
      { target, set: ['quantity', 'toString'] },
    ]
    for (const [index, options] of attempts.entries()) {
      await expect(upsertMany(db, stock, [], options as never), `attempt ${index}`).rejects.toEqual(invalid)
    }
  })
})

it('recognizes its errors by structure, also from another copy of the package', () => {
  const error = new SetBasedError('row-too-large', 'fixture')
  expect(isSetBasedError(error)).toBe(true)
  expect(isSetBasedError({ code: 'set-based', reason: 'duplicate-target' })).toBe(true)
  expect(isSetBasedError({ code: 'set-based', reason: 'other' })).toBe(false)
  expect(isSetBasedError(new Error('fixture'))).toBe(false)
  expect(isSetBasedError(null)).toBe(false)
})
