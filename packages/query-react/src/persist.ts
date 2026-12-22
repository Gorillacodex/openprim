import {
  dehydrate,
  hydrate,
  type DehydratedState,
  type Mutation,
  type Query,
  type QueryClient,
} from '@tanstack/react-query'

const DEFAULT_KEY_PREFIX = 'pq'
const DEFAULT_MAX_AGE_MS = 24 * 60 * 60 * 1000
const DEFAULT_MAX_BYTES = 4 * 1024 * 1024
const DEFAULT_THROTTLE_MS = 1000
const ANON_USER_KEY = 'anon'
/** Format of the stored envelope. An envelope with any other version, or none, is discarded. */
const ENVELOPE_VERSION = 1

export interface SyncStorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  key?(index: number): string | null
  length?: number
}

export interface PersistOptions {
  userId: string | null
  buster: string
  storage?: SyncStorageLike | null | undefined
  keyPrefix?: string
  /**
   * How old the data of a query may be, counted from when it was fetched or set; default 24 hours. Older data is neither saved nor
   * restored. It also removes a whole entry that no tab has saved for that long.
   */
  maxAgeMs?: number
  maxBytes?: number
  /** A change is saved this many milliseconds later, together with the changes that follow it until then; default 1000. */
  throttleMs?: number
  /**
   * Replaces the default rule: only a successful query with `meta: { persist: true }` is saved. A pending query is never
   * saved, because it has no data to restore.
   */
  shouldDehydrateQuery?: (query: Query) => boolean
  /** Selects the mutations to save, with their variables. By default none is saved. */
  shouldDehydrateMutation?: ((mutation: Mutation) => boolean) | undefined
  /**
   * Receives what went wrong with a save or a restore, such as a full storage. By then the stored entry has been removed, or
   * after a failed write reduced to its mutations. The client works on. It may be called at every save, and its own errors are
   * ignored.
   */
  onError?: ((error: unknown) => void) | undefined
}

interface PersistedEnvelope {
  version: typeof ENVELOPE_VERSION
  buster: string
  timestamp: number
  clientState: DehydratedState
}

class QueryPersistenceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'QueryPersistenceError'
  }
}

function isBrowserStorage(storage: SyncStorageLike | null | undefined): storage is SyncStorageLike {
  return storage != null
}

function defaultStorage(): SyncStorageLike | null | undefined {
  if (typeof window === 'undefined') return undefined
  try {
    return window.localStorage
  } catch {
    // The browser blocks storage for this page.
    return undefined
  }
}

function normalizeUserId(userId: string | null): string {
  const trimmed = userId?.trim()
  return trimmed && trimmed.length > 0 ? trimmed : ANON_USER_KEY
}

function normalizeBuster(buster: string): string {
  const trimmed = buster.trim()
  if (trimmed.length === 0) {
    throw new QueryPersistenceError('PersistOptions.buster must be a non-empty string')
  }

  return trimmed
}

function normalizePrefix(keyPrefix: string | undefined): string {
  const trimmed = keyPrefix?.trim()
  if (!trimmed) {
    return DEFAULT_KEY_PREFIX
  }

  return trimmed
}

function defaultShouldDehydrateQuery(query: Query): boolean {
  return query.state.status === 'success' && query.meta?.persist === true
}

function defaultShouldDehydrateMutation(): boolean {
  return false
}

/** Whether the query has data that may still be restored. */
function isRestorable({ status, dataUpdatedAt }: Query['state'], maxAgeMs: number): boolean {
  return status !== 'pending' && Date.now() - dataUpdatedAt <= maxAgeMs
}

function isPersistedEnvelope(value: unknown): value is PersistedEnvelope {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  const candidate = value as Partial<PersistedEnvelope>
  return (
    candidate.version === ENVELOPE_VERSION &&
    typeof candidate.buster === 'string' &&
    typeof candidate.timestamp === 'number' &&
    typeof candidate.clientState === 'object' &&
    candidate.clientState !== null
  )
}

/** What may be restored from a stored entry, or null when that is nothing. Throws when the entry cannot be read. */
function parseEntry(entry: string, buster: string, maxAgeMs: number): DehydratedState | null {
  const envelope: unknown = JSON.parse(entry)
  if (
    !isPersistedEnvelope(envelope) ||
    envelope.buster !== buster ||
    Date.now() - envelope.timestamp > maxAgeMs
  ) {
    return null
  }

  const { mutations } = envelope.clientState
  const queries = envelope.clientState.queries.filter(({ state }) => isRestorable(state, maxAgeMs))
  return queries.length === 0 && mutations.length === 0 ? null : { mutations, queries }
}

function encodedSize(value: string): number {
  return new TextEncoder().encode(value).length
}

/** The entry to store, without the oldest queries if they do not all fit, or null when there is nothing to store. */
function serializeEntry(envelope: PersistedEnvelope, maxBytes: number): string | null {
  const { mutations } = envelope.clientState
  const queries = [...envelope.clientState.queries].sort(
    (left, right) => left.state.dataUpdatedAt - right.state.dataUpdatedAt,
  )
  while (queries.length > 0 || mutations.length > 0) {
    const entry = JSON.stringify({ ...envelope, clientState: { mutations, queries } })
    if (encodedSize(entry) <= maxBytes) return entry
    if (queries.shift() === undefined) return null
  }
  return null
}

/** The storage key of a user's entry. Give it the `keyPrefix` of `installPersistence`, if you set one. */
export function persistKeyForUser(userId: string | null, keyPrefix?: string): string {
  return `${normalizePrefix(keyPrefix)}:${normalizeUserId(userId)}`
}

export function installPersistence(
  queryClient: QueryClient,
  options: PersistOptions,
): () => void {
  const storage = options.storage ?? defaultStorage()
  if (!isBrowserStorage(storage)) {
    return () => undefined
  }

  const buster = normalizeBuster(options.buster)
  const storageKey = persistKeyForUser(options.userId, options.keyPrefix)
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  const throttleMs = options.throttleMs ?? DEFAULT_THROTTLE_MS
  const shouldDehydrateQuery = options.shouldDehydrateQuery ?? defaultShouldDehydrateQuery

  /** Never throws. After a failure the entry goes, because an older one could hold a mutation that has already run. */
  const discard = (): void => {
    try {
      storage.removeItem(storageKey)
    } catch {
      // The storage fails at everything. The first error says enough.
    }
  }

  /** Never throws. */
  const report = (error: unknown): void => {
    try {
      options.onError?.(error)
    } catch {
      // There is nowhere left to report a failing report.
    }
  }

  const write = (envelope: PersistedEnvelope): void => {
    const entry = serializeEntry(envelope, maxBytes)
    if (entry === null) storage.removeItem(storageKey)
    else storage.setItem(storageKey, entry)
  }

  const restore = (): void => {
    const entry = storage.getItem(storageKey)
    if (entry == null) return
    const state = parseEntry(entry, buster, maxAgeMs)
    if (state === null) storage.removeItem(storageKey)
    else hydrate(queryClient, state)
  }

  const save = (): void => {
    const envelope: PersistedEnvelope = {
      version: ENVELOPE_VERSION,
      buster,
      timestamp: Date.now(),
      // Always pass both filters: dehydrate() fills a missing one from the client's defaults.
      clientState: dehydrate(queryClient, {
        shouldDehydrateQuery: (query) =>
          isRestorable(query.state, maxAgeMs) && shouldDehydrateQuery(query),
        shouldDehydrateMutation: options.shouldDehydrateMutation ?? defaultShouldDehydrateMutation,
      }),
    }
    try {
      write(envelope)
    } catch (error) {
      // Queries can be fetched again. A mutation is something a person did, so try to keep those.
      write({ ...envelope, clientState: { ...envelope.clientState, queries: [] } })
      report(error)
    }
  }

  try {
    restore()
  } catch (error) {
    discard()
    report(error)
  }

  let timeoutId: ReturnType<typeof setTimeout> | null = null

  const scheduleSave = (): void => {
    // The save that is already due includes this change. Moving it would postpone it for as long as changes keep coming.
    timeoutId ??= setTimeout(() => {
      timeoutId = null
      try {
        save()
      } catch (error) {
        discard()
        report(error)
      }
    }, throttleMs)
  }

  const unsubscribeQueries = queryClient.getQueryCache().subscribe(scheduleSave)
  // A saved mutation that has run must leave storage soon, or a reload would run it again.
  const unsubscribeMutations = options.shouldDehydrateMutation
    ? queryClient.getMutationCache().subscribe(scheduleSave)
    : undefined

  return () => {
    unsubscribeQueries()
    unsubscribeMutations?.()
    if (timeoutId !== null) clearTimeout(timeoutId)
  }
}

/**
 * Removes saved entries: of every user under the prefix, or with `userId` of that user only, where `null` is the anonymous
 * one. Throws when it cannot find the entries of every user, because the storage has no `key` and `length`.
 */
export function clearPersistedCache(
  options: {
    keyPrefix?: string
    userId?: string | null | undefined
    /** Default `true`, or `false` when `userId` is given. With `false` and no `userId`, the anonymous entry is removed. */
    allUsers?: boolean
    storage?: SyncStorageLike | null | undefined
  } = {},
): void {
  const storage = options.storage ?? defaultStorage()
  if (!isBrowserStorage(storage)) {
    return
  }

  if (!(options.allUsers ?? options.userId === undefined)) {
    storage.removeItem(persistKeyForUser(options.userId ?? null, options.keyPrefix))
    return
  }

  if (typeof storage.length !== 'number' || typeof storage.key !== 'function') {
    throw new QueryPersistenceError(
      'This storage cannot list its keys, so the entries of all users cannot be found. Pass userId to clear one user.',
    )
  }

  const keyPrefix = normalizePrefix(options.keyPrefix)
  const keysToRemove: string[] = []
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (key?.startsWith(`${keyPrefix}:`)) {
      keysToRemove.push(key)
    }
  }

  for (const key of keysToRemove) {
    storage.removeItem(key)
  }
}
