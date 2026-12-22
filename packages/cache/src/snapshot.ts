import { assertAt, assertNames, assertNamesOnce } from './snapshot/entries.js'

/** What a store keeps for one name. */
export interface SnapshotEntry {
  readonly name: string
  /** When the source of the value was read. It orders the snapshots of one name. */
  readonly at: number
  /** The value as JSON text. */
  readonly value: string
}

/**
 * Where snapshots are kept. Both methods are asynchronous and take and return plain data, so a store can be in another process,
 * behind a remote call.
 */
export interface SnapshotStore {
  /**
   * Keeps each entry unless the stored one of that name has a later `at`; an equal `at` is replaced. Resolves to the names it
   * kept.
   *
   * The whole call is one atomic operation: the comparison and the write cannot be separated by another writer, and on an
   * error nothing is kept. A `get` followed by a `put` does not do this, which is why the port has neither.
   */
  keep(entries: readonly SnapshotEntry[]): Promise<readonly string[]>
  /** The stored entries of these names, in any order, as one consistent view. A name that was never kept is left out. */
  read(names: readonly string[]): Promise<readonly SnapshotEntry[]>
}

export interface Snapshot<T = unknown> {
  /** When the source of the value was read: milliseconds since the epoch, or the `at` the writer passed. */
  readonly at: number
  readonly value: T
}

export interface RefreshedSnapshot<T = unknown> extends Snapshot<T> {
  /** False when a later snapshot was already stored. That one stays, and `value` is not what readers get. */
  readonly kept: boolean
}

export interface SnapshotsOptions {
  store: SnapshotStore
  /** Milliseconds since the epoch; default `Date.now`. */
  now?: (() => number) | undefined
}

export interface RefreshOptions {
  /**
   * The order of this snapshot, instead of the time of the call. Pass it when several writers with their own clocks refresh one
   * name and the source has a better order, such as a commit sequence number. Read it before the data, or in the same database
   * snapshot as the data. Use one kind of number for a name: any time in milliseconds is later than a small sequence number.
   */
  at?: number | undefined
}

export interface Snapshots {
  /** The stored snapshot, however old it is, or undefined when none was kept. */
  read<T>(name: string): Promise<Snapshot<T> | undefined>
  /** Several snapshots with one call to the store. A name that was never kept is absent. */
  readMany<T extends object = Record<string, unknown>>(
    names: readonly (keyof T & string)[],
  ): Promise<{ [K in keyof T]?: Snapshot<T[K]> }>
  /**
   * Derives a value and keeps it, unless a later one is stored by then. The time is taken before `derive` starts. Rejects with
   * the error of `derive` or of the store, and with a `TypeError` for a value JSON cannot hold, such as `undefined`; the last
   * snapshot then stays.
   */
  refresh<T>(name: string, derive: () => Promise<T>, options?: RefreshOptions): Promise<RefreshedSnapshot<T>>
  /**
   * `refresh` for several names with one `derive`, kept in one call to the store. `derive` returns an object with exactly these
   * names; when one is missing, undefined or extra, the call rejects with a `TypeError` and keeps none.
   */
  refreshMany<T extends object>(
    names: readonly (keyof T & string)[],
    derive: () => Promise<T>,
    options?: RefreshOptions,
  ): Promise<{ [K in keyof T]: RefreshedSnapshot<T[K]> }>
}

/**
 * Answers that are derived ahead of time and kept, so that a reader gets one stored value instead of running the queries
 * behind it. A snapshot has no expiry: it stays until a later one replaces it.
 */
export function createSnapshots(options: SnapshotsOptions): Snapshots {
  const { store } = options
  const now = options.now ?? (() => Date.now())

  async function readAll(names: readonly string[]): Promise<Record<string, Snapshot>> {
    assertNames(names)
    const entries = await store.read(names)
    return Object.fromEntries(entries.map(({ name, at, value }) => [name, { at, value: JSON.parse(value) as unknown }]))
  }

  async function refreshAll(
    names: readonly string[],
    derive: () => Promise<object>,
    // Read here, before `derive` starts. A slow derivation of old data then has an older time than a faster one that started
    // later and read newer data, and cannot replace it.
    { at = now() }: RefreshOptions = {},
  ): Promise<Record<string, RefreshedSnapshot>> {
    assertNamesOnce(names)
    assertAt(at)
    const entries = toEntries(names, at, await derive())
    const kept = await store.keep(entries)
    return Object.fromEntries(
      entries.map(({ name, value }) => [name, { at, value: JSON.parse(value) as unknown, kept: kept.includes(name) }]),
    )
  }

  return {
    async read<T>(name: string) {
      const snapshots = await readAll([name])
      return Object.hasOwn(snapshots, name) ? (snapshots[name] as Snapshot<T>) : undefined
    },

    async readMany<T extends object>(names: readonly (keyof T & string)[]) {
      return (await readAll(names)) as { [K in keyof T]?: Snapshot<T[K]> }
    },

    async refresh<T>(name: string, derive: () => Promise<T>, refreshOptions?: RefreshOptions) {
      const snapshots = await refreshAll([name], async () => ({ [name]: await derive() }), refreshOptions)
      return snapshots[name] as RefreshedSnapshot<T>
    },

    async refreshMany<T extends object>(
      names: readonly (keyof T & string)[],
      derive: () => Promise<T>,
      refreshOptions?: RefreshOptions,
    ) {
      return (await refreshAll(names, derive, refreshOptions)) as { [K in keyof T]: RefreshedSnapshot<T[K]> }
    },
  }
}

/** All or nothing: a derivation that forgot a name would otherwise leave its old snapshot in place unnoticed. */
function toEntries(names: readonly string[], at: number, derived: object): SnapshotEntry[] {
  const values = new Map<string, unknown>(Object.entries(derived))
  const extra = [...values.keys()].find((name) => !names.includes(name))
  if (extra !== undefined) throw new TypeError(`derive returned "${extra}", which is not a name of this refresh`)
  return names.map((name) => {
    const value = JSON.stringify(values.get(name)) as string | undefined
    if (value === undefined) throw new TypeError(`derive returned no value for "${name}"; return null for "nothing there"`)
    return { name, at, value }
  })
}
