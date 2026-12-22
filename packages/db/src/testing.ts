/**
 * Query counting for tests: does an operation send the same number of queries whatever the number of rows?
 *
 * The counter is a Drizzle `Logger`, so it sees what Drizzle hands to the driver and nothing sent around Drizzle. It reads
 * the SQL text only. The bound parameters Drizzle passes beside it can hold personal data and are never kept or reported.
 */
import type { Logger } from 'drizzle-orm'

/** Pass it as the `logger` of the database client the measured operation uses. */
export interface QueryCounter extends Logger {
  logQuery(query: string): void
}

/** What one measured run did. */
export interface CountedQueries<T> {
  /** What the work resolved to. */
  readonly result: T
  readonly queries: number
  /** The SQL text of each query, in the order sent, without parameter values. */
  readonly statements: readonly string[]
}

/** One measured run of `expectQueriesIndependentOf`. */
export interface SizedQueries<T> extends CountedQueries<T> {
  /** The size that was seeded for this run. */
  readonly size: number
}

export interface IndependentQueriesOptions<T> {
  /** Two positive whole numbers, the smaller first. Default 1 and 10. */
  readonly sizes?: readonly [small: number, large: number] | undefined
  /** Leaves exactly `size` rows for the operation. Called once per size on the same database; not counted. */
  readonly seed: (size: number) => unknown
  /** The operation under test, run once per size. It must await everything it sends. */
  readonly run: () => T
}

const reasons = ['invalid-input', 'overlap', 'no-queries', 'size-dependent', 'over-budget'] as const

export type QueryCountErrorReason = (typeof reasons)[number]

/** A failed expectation or a misused counter. It carries SQL text and counts, never parameter values. */
export class QueryCountError extends Error {
  readonly code = 'query-count'
  /** The count of each measured run, in order; empty when nothing was measured. */
  readonly counts: readonly number[]
  /** The statement that repeated, for `size-dependent` and `over-budget`. */
  readonly statement: string | undefined

  constructor(
    readonly reason: QueryCountErrorReason,
    message: string,
    details: { readonly counts?: readonly number[]; readonly statement?: string } = {},
  ) {
    super(message)
    this.name = 'QueryCountError'
    this.counts = details.counts ?? []
    this.statement = details.statement
  }
}

export function isQueryCountError(error: unknown): error is QueryCountError {
  if (typeof error !== 'object' || error === null) return false
  const candidate = error as { code?: unknown; reason?: unknown }
  return candidate.code === 'query-count' && (reasons as readonly unknown[]).includes(candidate.reason)
}

interface CounterState {
  reserved: boolean
  /** Where the open measurement collects; undefined while none is open. */
  statements: string[] | undefined
}

const states = new WeakMap<object, CounterState>()

export function createQueryCounter(): QueryCounter {
  const state: CounterState = { reserved: false, statements: undefined }
  const counter: QueryCounter = {
    logQuery(query) { state.statements?.push(query) },
  }
  states.set(counter, state)
  return counter
}

type Measure = <T>(work: () => T) => Promise<CountedQueries<Awaited<T>>>

/** Holds the counter for one whole check, seeding included, so no other measurement can pick up its queries. */
async function withCounter<R>(counter: QueryCounter, check: (measure: Measure) => Promise<R>): Promise<R> {
  const state = states.get(counter)
  if (state === undefined) throw new QueryCountError('invalid-input', 'counter must come from createQueryCounter()')
  if (state.reserved) {
    throw new QueryCountError('overlap', 'This counter is already measuring. Await one measurement before starting the next, or use a second counter on a second client.')
  }
  state.reserved = true
  try {
    return await check(async (work) => {
      const statements: string[] = []
      state.statements = statements
      try {
        const result = await work()
        return { result, queries: statements.length, statements }
      } finally {
        state.statements = undefined
      }
    })
  } finally {
    state.reserved = false
  }
}

function requireFunction(name: string, value: unknown): void {
  if (typeof value !== 'function') throw new QueryCountError('invalid-input', `${name} must be a function`)
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
const queries = (count: number) => plural(count, 'query', 'queries')
const times = (count: number) => plural(count, 'time', 'times')

function noQueries(counts: readonly number[]): QueryCountError {
  return new QueryCountError(
    'no-queries',
    'The operation sent no queries through this counter, so the check proves nothing. Pass the counter as the `logger` of the client the operation uses.',
    { counts },
  )
}

function tally(statements: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const statement of statements) counts.set(statement, (counts.get(statement) ?? 0) + 1)
  return counts
}

/** The statement whose count differs most between two runs; of equals, the one sent most often. */
function mostChanged(before: readonly string[], after: readonly string[]) {
  const from = tally(before)
  const to = tally(after)
  let found = { statement: '', from: 0, to: 0 }
  const change = (entry: typeof found) => Math.abs(entry.to - entry.from)
  for (const statement of new Set([...after, ...before])) {
    const entry = { statement, from: from.get(statement) ?? 0, to: to.get(statement) ?? 0 }
    const larger = change(entry) - change(found) || Math.max(entry.from, entry.to) - Math.max(found.from, found.to)
    if (larger > 0) found = entry
  }
  return found
}

/** Runs the work and reports what it sent. Zero is a valid answer here; the two expectations below refuse it. */
export async function countQueries<T>(counter: QueryCounter, work: () => T): Promise<CountedQueries<Awaited<T>>> {
  requireFunction('work', work)
  return withCounter(counter, (measure) => measure(work))
}

/**
 * Seeds and runs the operation at a small and a larger size, and rejects with `size-dependent` unless both runs sent the
 * same number of queries. Rejects with `no-queries` when neither run sent any. Resolves to both measurements, so a test can
 * also check that each run saw the rows it was seeded with.
 */
export async function expectQueriesIndependentOf<T>(
  counter: QueryCounter,
  options: IndependentQueriesOptions<T>,
): Promise<readonly [small: SizedQueries<Awaited<T>>, large: SizedQueries<Awaited<T>>]> {
  const { sizes = [1, 10], seed, run } = options
  if (!Array.isArray(sizes) || sizes.length !== 2 || !sizes.every((size) => Number.isSafeInteger(size) && size > 0) || sizes[0] >= sizes[1]) {
    throw new QueryCountError('invalid-input', 'sizes must be two positive whole numbers, the smaller first')
  }
  requireFunction('seed', seed)
  requireFunction('run', run)
  return withCounter(counter, async (measure) => {
    const runAt = async (size: number) => {
      await seed(size)
      return { size, ...await measure(run) }
    }
    const small = await runAt(sizes[0])
    const large = await runAt(sizes[1])
    const counts = [small.queries, large.queries]
    if (small.queries !== large.queries) {
      const changed = mostChanged(small.statements, large.statements)
      throw new QueryCountError(
        'size-dependent',
        `The operation sent ${queries(small.queries)} at size ${small.size} and ${queries(large.queries)} at size ${large.size}. `
          + `This statement was sent ${times(changed.from)} at size ${small.size} and ${times(changed.to)} at size ${large.size}:\n${changed.statement}`,
        { counts, statement: changed.statement },
      )
    }
    if (small.queries === 0) throw noQueries(counts)
    return [small, large]
  })
}

/**
 * Runs the operation once, and rejects with `over-budget` when it sent more than `max` queries (a positive whole number) or
 * with `no-queries` when it sent none. Resolves to the measurement.
 */
export async function expectQueryBudget<T>(
  counter: QueryCounter,
  max: number,
  work: () => T,
): Promise<CountedQueries<Awaited<T>>> {
  if (!Number.isSafeInteger(max) || max < 1) {
    throw new QueryCountError('invalid-input', 'max must be a positive whole number')
  }
  const counted = await countQueries(counter, work)
  if (counted.queries === 0) throw noQueries([0])
  if (counted.queries > max) {
    const { statement, to } = mostChanged([], counted.statements)
    throw new QueryCountError(
      'over-budget',
      `The operation sent ${queries(counted.queries)}, at most ${max} allowed. This statement was sent ${times(to)}:\n${statement}`,
      { counts: [counted.queries], statement },
    )
  }
  return counted
}
