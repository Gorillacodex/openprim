import type { SnapshotEntry, SnapshotStore } from '../snapshot.js'
import { assertEntries, assertNames, replaces } from './entries.js'

/**
 * Snapshot store for one process: tests and development. It copies entries in and out, as a store in another process does, so
 * a caller cannot change a stored one through a reference.
 */
export function createMemorySnapshotStore(): SnapshotStore {
  const stored = new Map<string, SnapshotEntry>()

  return {
    async keep(entries) {
      assertEntries(entries)
      const kept = entries.filter((entry) => replaces(stored.get(entry.name), entry))
      for (const entry of kept) stored.set(entry.name, { ...entry })
      return kept.map(({ name }) => name)
    },

    async read(names) {
      assertNames(names)
      return names.flatMap((name) => {
        const entry = stored.get(name)
        return entry === undefined ? [] : [{ ...entry }]
      })
    },
  }
}
