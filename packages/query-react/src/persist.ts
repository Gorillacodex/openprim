import {
  dehydrate,
  hydrate,
  type Mutation,
  type Query,
  type QueryClient,
} from '@tanstack/react-query'
import type { PersistedClient } from '@tanstack/react-query-persist-client'
import { createSyncStoragePersister } from '@tanstack/query-sync-storage-persister'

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
  maxAgeMs?: number
  maxBytes?: number
  throttleMs?: number
  /** Replaces the default rule: only a successful query with `meta: { persist: true }` is saved. */
  shouldDehydrateQuery?: (query: Query) => boolean
  /** Selects the mutations to save, with their variables. By default none is saved. */
  shouldDehydrateMutation?: ((mutation: Mutation) => boolean) | undefined
}

interface PersistedEnvelope {
  version: typeof ENVELOPE_VERSION
  buster: string
  timestamp: number
  clientState: PersistedClient['clientState']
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

function defaultStorage(): SyncStorageLike | undefined {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return undefined
  }

  return window.localStorage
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

function createEnvelope(
  queryClient: QueryClient,
  options: Pick<PersistOptions, 'buster' | 'shouldDehydrateQuery' | 'shouldDehydrateMutation'>,
): PersistedEnvelope {
  return {
    version: ENVELOPE_VERSION,
    buster: normalizeBuster(options.buster),
    timestamp: Date.now(),
    // Always pass both filters: dehydrate() fills a missing one from the client's defaults.
    clientState: dehydrate(queryClient, {
      shouldDehydrateQuery: options.shouldDehydrateQuery ?? defaultShouldDehydrateQuery,
      shouldDehydrateMutation: options.shouldDehydrateMutation ?? defaultShouldDehydrateMutation,
    }),
  }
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

function readEnvelope(
  storage: SyncStorageLike,
  key: string,
  buster: string,
  maxAgeMs: number,
): PersistedEnvelope | null {
  const raw = storage.getItem(key)
  if (raw == null) {
    return null
  }

  try {
    const parsed: unknown = JSON.parse(raw)
    if (!isPersistedEnvelope(parsed)) {
      storage.removeItem(key)
      return null
    }

    if (parsed.buster !== buster || Date.now() - parsed.timestamp > maxAgeMs) {
      storage.removeItem(key)
      return null
    }

    return parsed
  } catch {
    storage.removeItem(key)
    return null
  }
}

function encodedSize(value: string): number {
  return new TextEncoder().encode(value).length
}

function trimOldestQueries(envelope: PersistedEnvelope): PersistedEnvelope {
  return {
    ...envelope,
    clientState: {
      ...envelope.clientState,
      queries: [...envelope.clientState.queries].sort(
        (left, right) => left.state.dataUpdatedAt - right.state.dataUpdatedAt,
      ),
    },
  }
}

function enforceSizeLimit(
  baseEnvelope: PersistedEnvelope,
  storage: SyncStorageLike,
  key: string,
  maxBytes: number,
  persister: ReturnType<typeof createSyncStoragePersister>,
): void {
  let envelope = trimOldestQueries(baseEnvelope)
  let serialized = JSON.stringify(envelope)

  while (encodedSize(serialized) > maxBytes && envelope.clientState.queries.length > 0) {
    envelope = {
      ...envelope,
      clientState: {
        ...envelope.clientState,
        queries: envelope.clientState.queries.slice(1),
      },
    }
    serialized = JSON.stringify(envelope)
  }

  const { queries, mutations } = envelope.clientState
  if ((queries.length === 0 && mutations.length === 0) || encodedSize(serialized) > maxBytes) {
    storage.removeItem(key)
    return
  }

  void persister.persistClient(envelope)
}

export function persistKeyForUser(userId: string | null): string {
  return `${DEFAULT_KEY_PREFIX}:${normalizeUserId(userId)}`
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
  const keyPrefix = normalizePrefix(options.keyPrefix)
  const storageKey = `${keyPrefix}:${normalizeUserId(options.userId)}`
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
  const throttleMs = options.throttleMs ?? DEFAULT_THROTTLE_MS
  let active = true
  const persister = createSyncStoragePersister({
    storage: {
      getItem: (key) => storage.getItem(key),
      // The persister writes in a later task. After uninstall, that write must not bring back a cleared entry.
      setItem: (key, value) => {
        if (active) storage.setItem(key, value)
      },
      removeItem: (key) => storage.removeItem(key),
    },
    key: storageKey,
    throttleTime: 0,
  })

  const restored = readEnvelope(storage, storageKey, buster, maxAgeMs)
  if (restored) {
    hydrate(queryClient, restored.clientState)
  }

  let timeoutId: ReturnType<typeof setTimeout> | null = null

  const flush = (): void => {
    timeoutId = null
    if (!active) {
      return
    }

    try {
      const envelope = createEnvelope(queryClient, options)
      enforceSizeLimit(envelope, storage, storageKey, maxBytes, persister)
    } catch {
      storage.removeItem(storageKey)
    }
  }

  const scheduleSave = (): void => {
    if (!active) {
      return
    }

    if (timeoutId !== null) {
      clearTimeout(timeoutId)
    }

    timeoutId = setTimeout(flush, throttleMs)
  }

  const unsubscribeQueries = queryClient.getQueryCache().subscribe(scheduleSave)
  // A saved mutation that has run must leave storage soon, or a reload would run it again.
  const unsubscribeMutations = options.shouldDehydrateMutation
    ? queryClient.getMutationCache().subscribe(scheduleSave)
    : undefined

  return () => {
    active = false
    if (timeoutId !== null) {
      clearTimeout(timeoutId)
      timeoutId = null
    }
    unsubscribeQueries()
    unsubscribeMutations?.()
  }
}

export function clearPersistedCache(
  options: {
    keyPrefix?: string
    allUsers?: boolean
    storage?: SyncStorageLike | null | undefined
  } = {},
): void {
  const storage = options.storage ?? defaultStorage()
  if (!isBrowserStorage(storage)) {
    return
  }

  const keyPrefix = normalizePrefix(options.keyPrefix)
  const allUsers = options.allUsers ?? true

  if (!allUsers) {
    storage.removeItem(`${keyPrefix}:${ANON_USER_KEY}`)
    return
  }

  if (typeof storage.length !== 'number' || typeof storage.key !== 'function') {
    return
  }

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
