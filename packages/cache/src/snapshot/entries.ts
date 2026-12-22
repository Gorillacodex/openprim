import type { SnapshotEntry } from '../snapshot.js'

/** The ordering rule: an entry replaces the stored one unless that one is later. */
export function replaces(stored: Pick<SnapshotEntry, 'at'> | undefined, entry: SnapshotEntry): boolean {
  return stored === undefined || entry.at >= stored.at
}

export function assertNames(names: readonly string[]): void {
  for (const name of names) {
    if (typeof name !== 'string' || name === '') throw new TypeError('A snapshot name must be a non-empty string')
  }
}

export function assertNamesOnce(names: readonly string[]): void {
  assertNames(names)
  if (new Set(names).size !== names.length) throw new TypeError('A snapshot name can be in one call only once')
}

/** NaN matters most: no later time compares as greater, so a snapshot stored with it could never be replaced. */
export function assertAt(at: number): void {
  if (!Number.isFinite(at)) throw new TypeError('The time of a snapshot must be a finite number')
}

/** For stores, which can be called without `createSnapshots`. */
export function assertEntries(entries: readonly SnapshotEntry[]): void {
  assertNamesOnce(entries.map(({ name }) => name))
  for (const { at, value } of entries) {
    assertAt(at)
    if (typeof value !== 'string') throw new TypeError('The value of a snapshot entry must be JSON text')
  }
}
