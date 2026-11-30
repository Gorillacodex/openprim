import type {
  IdempotencyCompareAndSwapInput,
  IdempotencyRecord,
  IdempotencyStore,
  VersionedIdempotencyRecord,
} from '../idempotency.js'

interface StoredRecord {
  version: string
  record: IdempotencyRecord
}

export class MemoryIdempotencyStore implements IdempotencyStore {
  private readonly records = new Map<string, StoredRecord>()
  private version = 0

  async read(key: string): Promise<VersionedIdempotencyRecord | null> {
    const current = this.records.get(key)
    return current
      ? { version: current.version, record: { ...current.record } }
      : null
  }

  async compareAndSwap(input: IdempotencyCompareAndSwapInput): Promise<boolean> {
    const current = this.records.get(input.key)
    const currentVersion = current?.version ?? null
    if (currentVersion !== input.expectedVersion) return false

    if (input.next === null) {
      this.records.delete(input.key)
      return true
    }

    this.version += 1
    this.records.set(input.key, {
      version: String(this.version),
      record: { ...input.next },
    })
    return true
  }

  inspect(key: string): IdempotencyRecord | null {
    const current = this.records.get(key)
    return current ? { ...current.record } : null
  }

  clear(): void {
    this.records.clear()
  }
}
