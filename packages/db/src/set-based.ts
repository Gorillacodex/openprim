import { aliasedTableColumn, getTableColumns, isSQLWrapper, sql, type SQL, type SQLWrapper } from 'drizzle-orm'
import type { PgColumn, PgInsertValue, PgTable, PgUpdateSetSource } from 'drizzle-orm/pg-core'
import type { Database } from './index.js'

const ELEMENT_TYPES = [
  'text', 'uuid', 'smallint', 'integer', 'bigint', 'numeric', 'boolean', 'date', 'timestamp', 'timestamptz',
] as const

/** The Postgres type of the values in a set. The name is written into the statement, so the list is closed. */
export type ArrayElementType = (typeof ELEMENT_TYPES)[number]

/** One value of a set. Null is not one, since it equals nothing in SQL; test for it with Drizzle's `isNull`. */
export type SetValue = string | number | bigint | boolean | Date

/** Any Drizzle Postgres handle, in or out of a transaction. */
export type SetBasedHandle = Pick<Database, 'insert'>

export interface InsertManyOptions {
  /**
   * The most bind parameters one statement may carry, 1 to 65535. Default 32767, which every supported driver can send.
   * Raise it only for a driver known to take more: PGlite drops a larger statement, and postgres-js refuses 65534.
   */
  readonly maxParams?: number | undefined
}

export interface UpsertManyOptions<TTable extends PgTable> extends InsertManyOptions {
  /** The columns of the unique index that detects a conflict. */
  readonly target: PgColumn | readonly PgColumn[]
  /** The columns an existing row takes from the incoming one, or a Drizzle update set. */
  readonly set: readonly (keyof TTable['_']['columns'] & string)[] | PgUpdateSetSource<TTable>
  /**
   * The predicate of the target's unique index, when that index is partial. It is not evaluated here: two rows with one
   * target are refused even if the index would hold only one of them.
   */
  readonly targetWhere?: SQL | undefined
  /** Updates only the existing rows that match. */
  readonly setWhere?: SQL | undefined
}

const ERROR_REASONS = ['invalid-input', 'duplicate-target', 'row-too-large', 'unknown-row-count'] as const
export type SetBasedErrorReason = (typeof ERROR_REASONS)[number]

/**
 * A call this module refused before sending anything, except for `unknown-row-count`, which comes after a statement was
 * sent: outside a transaction, rows may have been written. The message names positions and columns, never a value.
 */
export class SetBasedError extends Error {
  readonly code = 'set-based'

  constructor(readonly reason: SetBasedErrorReason, message: string) {
    super(message)
    this.name = 'SetBasedError'
  }
}

export function isSetBasedError(error: unknown): error is SetBasedError {
  if (typeof error !== 'object' || error === null) return false
  const candidate = error as { code?: unknown; reason?: unknown }
  return candidate.code === 'set-based' && (ERROR_REASONS as readonly unknown[]).includes(candidate.reason)
}

function invalid(message: string): SetBasedError {
  return new SetBasedError('invalid-input', message)
}

function elementText(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'bigint' || typeof value === 'boolean') return String(value)
  // An integer past the safe range has already lost digits, so it could name another row.
  if (typeof value === 'number' && Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value))) return String(value)
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString()
  throw invalid('A set may hold only strings, bigints, booleans, valid dates and numbers that are finite and, if whole, safe integers')
}

/**
 * All the values as one bound parameter. It is sent as the text of a Postgres array, because the drivers disagree on a
 * JavaScript array: postgres-js declares it as its first element's type, which fails for booleans, bigints and dates.
 */
function arrayParameter(values: unknown, type: unknown): SQL {
  if (!(ELEMENT_TYPES as readonly unknown[]).includes(type)) throw invalid(`The element type must be one of ${ELEMENT_TYPES.join(', ')}`)
  if (!Array.isArray(values)) throw invalid('A set must be an array')
  // Quoting every element keeps commas, braces, blanks and the word NULL as text. Array.from visits holes; map would skip them.
  const elements = Array.from(values, (value: unknown) => `"${elementText(value).replace(/["\\]/g, '\\$&')}"`)
  return sql`${`{${elements.join(',')}}`}::${sql.raw(type as ArrayElementType)}[]`
}

/**
 * `column = any($1::type[])`: true for a row whose column equals one of the values. The values are one bound parameter, so
 * the statement is the same for 1 value and for 10,000. An empty set matches nothing.
 */
export function anyOf(column: SQLWrapper, values: readonly SetValue[], type: ArrayElementType = 'text'): SQL {
  const parameter = arrayParameter(values, type)
  return values.length === 0 ? sql`false` : sql`${column} = any(${parameter})`
}

/**
 * `(a, b) in (select * from unnest($1::text[], $2::text[]))`: true for a row whose columns equal one whole tuple. Tuple i is
 * made of value i of each list; every list is one bound parameter. An empty set matches nothing.
 */
export function tuplesIn(
  columns: readonly SQLWrapper[],
  valueLists: readonly (readonly SetValue[])[],
  types: readonly ArrayElementType[] = columns.map(() => 'text'),
): SQL {
  if (columns.length < 2) throw invalid('tuplesIn needs at least two columns; use anyOf for one')
  if (valueLists.length !== columns.length || types.length !== columns.length) throw invalid('tuplesIn needs one value list and one element type per column')
  const parameters = valueLists.map((values, index) => arrayParameter(values, types[index]))
  const size = valueLists[0]!.length
  // unnest would fill a shorter list with nulls.
  if (valueLists.some((values) => values.length !== size)) throw invalid('tuplesIn needs value lists of one length')
  return size === 0 ? sql`false` : sql`(${sql.join([...columns], sql`, `)}) in (select * from unnest(${sql.join(parameters, sql`, `)}))`
}

/** The wire protocol counts bind parameters in 16 bits. */
const PROTOCOL_MAX_PARAMS = 65_535
/** PGlite reads the count as a signed number: over 32767 it writes nothing, reports no error and leaves its session broken. */
const DEFAULT_MAX_PARAMS = 32_767

type Row = Readonly<Record<string, unknown>>
type InsertStatement = PromiseLike<unknown> & { toSQL(): { readonly params: readonly unknown[] } }

function checkRows(rows: unknown): asserts rows is readonly Row[] {
  if (!Array.isArray(rows)) throw invalid('The rows must be an array')
  for (const row of rows as unknown[]) {
    if (typeof row !== 'object' || row === null) throw invalid('Every row must be an object')
  }
}

/**
 * Cuts the rows into statements of at most `maxParams` parameters. What a row binds is first estimated from the columns it
 * fills, then counted on the compiled statement, which also holds the parameters of values written as SQL and of a conflict
 * clause; a statement over the limit is built again with fewer rows.
 */
function buildStatements(table: PgTable, rows: readonly Row[], maxParams: number, build: (chunk: Row[]) => InsertStatement): InsertStatement[] {
  const columns = Object.entries(getTableColumns(table))
  const estimate = (row: Row) => columns.filter(([key, column]) =>
    row[key] !== undefined || column.defaultFn !== undefined || column.onUpdateFn !== undefined).length
  const statements: InsertStatement[] = []
  let start = 0
  while (start < rows.length) {
    let end = start
    let expected = 0
    do expected += estimate(rows[end++]!)
    while (end < rows.length && expected + estimate(rows[end]!) <= maxParams)

    let statement = build(rows.slice(start, end))
    let bound = statement.toSQL().params.length
    while (bound > maxParams) {
      const count = end - start
      if (count === 1) throw new SetBasedError('row-too-large', `The statement for row ${start} alone binds ${bound} parameters, over the limit of ${maxParams}`)
      end = start + Math.min(count - 1, Math.max(1, Math.floor((count * maxParams) / bound)))
      statement = build(rows.slice(start, end))
      bound = statement.toSQL().params.length
    }
    statements.push(statement)
    start = end
  }
  return statements
}

/** node-postgres, Neon and PGlite report the rows written as `rowCount`, postgres-js as `count`. */
function rowsWritten(result: unknown): number {
  const { rowCount, count } = Object(result) as { rowCount?: unknown; count?: unknown }
  const written = rowCount ?? count
  if (typeof written !== 'number') throw new SetBasedError('unknown-row-count', 'The driver did not report how many rows the statement wrote, so it may not have run')
  return written
}

async function write(table: PgTable, rows: readonly Row[], maxParams: number = DEFAULT_MAX_PARAMS, build: (chunk: Row[]) => InsertStatement): Promise<number> {
  if (!Number.isInteger(maxParams) || maxParams < 1 || maxParams > PROTOCOL_MAX_PARAMS) throw invalid(`maxParams must be an integer from 1 to ${PROTOCOL_MAX_PARAMS}`)
  let written = 0
  // Every statement is built before the first is sent, so a row that cannot fit is refused before anything is written.
  for (const statement of buildStatements(table, rows, maxParams, build)) written += rowsWritten(await statement)
  return written
}

/**
 * Inserts all the rows with one statement per chunk (one for most sets, none for no rows) and returns how many were written.
 *
 * **The chunks are atomic only inside a transaction the caller opened.** On a plain database handle each statement commits
 * by itself, so a failure leaves the chunks before it in place. Neon HTTP has no such transaction.
 */
export async function insertMany<TTable extends PgTable>(
  tx: SetBasedHandle,
  table: TTable,
  rows: readonly PgInsertValue<TTable>[],
  options: InsertManyOptions = {},
): Promise<number> {
  checkRows(rows)
  return write(table, rows, options.maxParams, (chunk) => tx.insert(table).values(chunk as PgInsertValue<TTable>[]))
}

/** Refuses two rows with one conflict target. Postgres sees them only within a statement; across two, the later would win. */
function refuseDuplicates(rows: readonly Row[], target: readonly (readonly [key: string, column: PgColumn])[]): void {
  const seen = new Map<string, number>()
  for (const [index, row] of rows.entries()) {
    const identity: string[] = []
    for (const [key, column] of target) {
      const value = row[key]
      const sent: unknown = value === undefined || value === null || isSQLWrapper(value) ? undefined : column.mapToDriverValue(value)
      // A null, a database default, SQL or binary data: only Postgres can tell whether two of them are equal.
      if (sent === undefined || sent === null || typeof sent === 'object') break
      identity.push(String(sent))
    }
    if (identity.length < target.length) continue
    const identityKey = JSON.stringify(identity)
    const first = seen.get(identityKey)
    if (first !== undefined) throw new SetBasedError('duplicate-target', `upsertMany: rows ${first} and ${index} have the same conflict target; merge them, or write them in separate calls`)
    seen.set(identityKey, index)
  }
}

function updateSet(columns: Record<string, PgColumn>, set: unknown): object {
  if (typeof set !== 'object' || set === null || Object.keys(set).length === 0) throw invalid('upsertMany: set must name the columns to update')
  if (!Array.isArray(set)) return set
  return Object.fromEntries(set.map((key: string) => {
    if (!Object.hasOwn(columns, key)) throw invalid('upsertMany: set must name columns of the table')
    // An alias, not a hand-written name, so that the handle's column casing applies.
    return [key, aliasedTableColumn(columns[key]!, 'excluded')]
  }))
}

/**
 * Inserts all the rows, updating the ones whose `target` already exists, with one statement per chunk; returns the rows
 * inserted or updated. A row that leaves out a column listed in `set` updates it to the column's default. Two rows with one
 * conflict target are refused before anything is sent.
 *
 * **The chunks are atomic only inside a transaction the caller opened**, as for {@link insertMany}.
 */
export async function upsertMany<TTable extends PgTable>(
  tx: SetBasedHandle,
  table: TTable,
  rows: readonly PgInsertValue<TTable>[],
  options: UpsertManyOptions<TTable>,
): Promise<number> {
  checkRows(rows)
  const columns: Record<string, PgColumn> = getTableColumns(table)
  const targetColumns = [options.target].flat() as PgColumn[]
  const target = targetColumns.flatMap((column) => Object.entries(columns).filter((entry) => entry[1] === column))
  if (target.length === 0 || target.length !== targetColumns.length) throw invalid('upsertMany: the target must be one or more columns of the table')
  const conflict = {
    target: targetColumns,
    set: updateSet(columns, options.set) as PgUpdateSetSource<TTable>,
    ...(options.targetWhere === undefined ? {} : { targetWhere: options.targetWhere }),
    ...(options.setWhere === undefined ? {} : { setWhere: options.setWhere }),
  }
  refuseDuplicates(rows, target)
  return write(table, rows, options.maxParams, (chunk) => tx.insert(table).values(chunk as PgInsertValue<TTable>[]).onConflictDoUpdate(conflict))
}
