import {
  MutationObserver,
  QueryClient,
  QueryObserver,
  onlineManager,
  type DehydratedState,
} from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearPersistedCache,
  installPersistence,
  persistKeyForUser,
  type PersistOptions,
  type SyncStorageLike,
} from './persist'

const USER_KEY = 'pq:user-1'
const SAVE_MS = 10

class MemoryStorage implements SyncStorageLike {
  private readonly values = new Map<string, string>()

  get length(): number {
    return this.values.size
  }

  clear(): void {
    this.values.clear()
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null
  }

  removeItem(key: string): void {
    this.values.delete(key)
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }
}

function createPersistedBlob(
  queryKey: readonly unknown[],
  data: unknown,
  envelope: Record<string, unknown> = { version: 1 },
): string {
  return JSON.stringify({
    ...envelope,
    buster: 'build-1',
    timestamp: Date.now(),
    clientState: {
      mutations: [],
      queries: [
        {
          queryKey,
          queryHash: JSON.stringify(queryKey),
          meta: { persist: true },
          state: {
            data,
            dataUpdatedAt: Date.now(),
            error: null,
            errorUpdateCount: 0,
            errorUpdatedAt: 0,
            fetchFailureCount: 0,
            fetchFailureReason: null,
            fetchMeta: null,
            isInvalidated: false,
            status: 'success',
            fetchStatus: 'idle',
          },
        },
      ],
    },
  })
}

function install(
  queryClient: QueryClient,
  storage: SyncStorageLike,
  options: Partial<PersistOptions> = {},
): () => void {
  return installPersistence(queryClient, {
    userId: 'user-1',
    buster: 'build-1',
    storage,
    throttleMs: SAVE_MS,
    ...options,
  })
}

/** Lets a scheduled save happen. Never run all timers: that also garbage-collects unused queries. */
async function waitForSave(): Promise<void> {
  await vi.advanceTimersByTimeAsync(SAVE_MS * 2)
}

async function load(
  queryClient: QueryClient,
  name: string,
  meta?: Record<string, unknown>,
): Promise<void> {
  await queryClient.fetchQuery({
    queryKey: [name],
    queryFn: () => `${name}-data`,
    ...(meta ? { meta } : {}),
  })
}

function savedState(storage: SyncStorageLike, key = USER_KEY): DehydratedState {
  const raw = storage.getItem(key)
  if (raw === null) {
    throw new Error(`nothing is stored under ${key}`)
  }
  return (JSON.parse(raw) as { clientState: DehydratedState }).clientState
}

function savedNames(storage: SyncStorageLike): unknown[] {
  return savedState(storage).queries.map((query) => query.queryKey[0])
}

/** Starts a mutation while offline, so that TanStack pauses it. */
async function pauseMutation(
  queryClient: QueryClient,
  mutationFn: (variables: string) => Promise<unknown>,
  variables = 'mutation-variables',
): Promise<void> {
  onlineManager.setOnline(false)
  void new MutationObserver(queryClient, { mutationKey: ['send'], mutationFn }).mutate(variables)
  await vi.advanceTimersByTimeAsync(0)
  expect(queryClient.getMutationCache().getAll()[0]?.state.isPaused).toBe(true)
}

describe('persist', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    onlineManager.setOnline(true)
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('builds a per-user key and falls back to anon', () => {
    expect(persistKeyForUser('user-1')).toBe('pq:user-1')
    expect(persistKeyForUser(null)).toBe('pq:anon')
  })

  it('hydrates synchronously during install so first render sees cached data', () => {
    const storage = new MemoryStorage()
    const queryClient = new QueryClient()
    const key = ['dashboard']

    storage.setItem(persistKeyForUser('user-1'), createPersistedBlob(key, 'cached'))

    installPersistence(queryClient, {
      userId: 'user-1',
      buster: 'build-1',
      storage,
      throttleMs: 10,
    })

    expect(queryClient.getQueryData(key)).toBe('cached')
  })

  it('cancels a pending throttled save after uninstall', async () => {
    const storage = new MemoryStorage()
    const queryClient = new QueryClient()
    const unsubscribe = installPersistence(queryClient, {
      userId: 'user-1',
      buster: 'build-1',
      storage,
      throttleMs: 50,
    })

    queryClient.setQueryData(['todos'], ['a'])
    unsubscribe()
    await vi.advanceTimersByTimeAsync(60)

    expect(storage.getItem(persistKeyForUser('user-1'))).toBeNull()
  })

  it('ignores a corrupt blob and keeps the client usable', () => {
    const storage = new MemoryStorage()
    const queryClient = new QueryClient()

    storage.setItem(persistKeyForUser('user-1'), '{not-json')

    expect(() =>
      installPersistence(queryClient, {
        userId: 'user-1',
        buster: 'build-1',
        storage,
      }),
    ).not.toThrow()
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0)
  })

  it('clears all user cache entries by default', () => {
    const storage = new MemoryStorage()
    storage.setItem('pq:user-a', 'a')
    storage.setItem('pq:user-b', 'b')
    storage.setItem('other:key', 'c')

    clearPersistedCache({ storage })

    expect(storage.getItem('pq:user-a')).toBeNull()
    expect(storage.getItem('pq:user-b')).toBeNull()
    expect(storage.getItem('other:key')).toBe('c')
  })

  describe('which queries are saved', () => {
    it('saves only queries whose meta.persist is exactly true', async () => {
      const storage = new MemoryStorage()
      const queryClient = new QueryClient()
      install(queryClient, storage)

      await load(queryClient, 'opted-in', { persist: true })
      await load(queryClient, 'no-meta')
      await load(queryClient, 'other-meta', { label: 'x' })
      await load(queryClient, 'false', { persist: false })
      await load(queryClient, 'string', { persist: 'true' })
      await load(queryClient, 'number', { persist: 1 })
      await load(queryClient, 'object', { persist: {} })
      await waitForSave()

      expect(savedNames(storage)).toEqual(['opted-in'])
      expect(storage.getItem(USER_KEY)).not.toContain('no-meta-data')
    })

    it('does not save an opted-in query that is pending or whose last fetch failed', async () => {
      const storage = new MemoryStorage()
      const queryClient = new QueryClient()
      install(queryClient, storage)
      const meta = { persist: true }

      await load(queryClient, 'good', meta)
      await load(queryClient, 'refetch-failed', meta)
      await expect(
        queryClient.fetchQuery({
          queryKey: ['refetch-failed'],
          queryFn: () => Promise.reject(new Error('down')),
          meta,
        }),
      ).rejects.toThrow('down')
      void queryClient.fetchQuery({
        queryKey: ['pending'],
        queryFn: () => new Promise<never>(() => undefined),
        meta,
      })
      await waitForSave()

      expect(savedNames(storage)).toEqual(['good'])
    })

    it("lets the host's shouldDehydrateQuery replace the rule", async () => {
      const storage = new MemoryStorage()
      const queryClient = new QueryClient()
      install(queryClient, storage, {
        shouldDehydrateQuery: (query) => query.queryKey[0] === 'chosen',
      })

      await load(queryClient, 'chosen')
      await load(queryClient, 'opted-in', { persist: true })
      await waitForSave()

      expect(savedNames(storage)).toEqual(['chosen'])
    })

    it("ignores the client's own default dehydrate filters", async () => {
      const storage = new MemoryStorage()
      const queryClient = new QueryClient({
        defaultOptions: {
          dehydrate: { shouldDehydrateQuery: () => true, shouldDehydrateMutation: () => true },
        },
      })
      install(queryClient, storage)

      await load(queryClient, 'opted-in', { persist: true })
      await load(queryClient, 'no-meta')
      await pauseMutation(queryClient, () => Promise.resolve())
      await waitForSave()

      expect(savedNames(storage)).toEqual(['opted-in'])
      expect(savedState(storage).mutations).toEqual([])
    })

    it('stops saving a query once it is used without the opt-in', async () => {
      const storage = new MemoryStorage()
      storage.setItem(USER_KEY, createPersistedBlob(['profile'], 'profile-data'))
      const queryClient = new QueryClient()
      install(queryClient, storage)

      const observer = new QueryObserver(queryClient, { queryKey: ['profile'], enabled: false })
      const unsubscribe = observer.subscribe(() => undefined)
      await waitForSave()
      unsubscribe()

      expect(observer.getCurrentResult().data).toBe('profile-data')
      expect(storage.getItem(USER_KEY)).toBeNull()
    })
  })

  describe('mutations', () => {
    it('does not save a paused mutation or its variables', async () => {
      const storage = new MemoryStorage()
      const queryClient = new QueryClient()
      install(queryClient, storage)

      await load(queryClient, 'opted-in', { persist: true })
      await pauseMutation(queryClient, () => Promise.resolve())
      await waitForSave()

      expect(savedState(storage).mutations).toEqual([])
      expect(storage.getItem(USER_KEY)).not.toContain('mutation-variables')
    })

    it('saves the mutations the host selects, without a query event', async () => {
      const storage = new MemoryStorage()
      const queryClient = new QueryClient()
      install(queryClient, storage, {
        shouldDehydrateMutation: (mutation) => mutation.state.variables === 'keep',
      })

      await pauseMutation(queryClient, () => Promise.resolve(), 'keep')
      await pauseMutation(queryClient, () => Promise.resolve(), 'drop')
      await waitForSave()

      expect(savedState(storage).mutations.map(({ state }) => state.variables)).toEqual(['keep'])
      expect(storage.getItem(USER_KEY)).not.toContain('drop')
    })

    it('removes a selected mutation from storage once it has run', async () => {
      const storage = new MemoryStorage()
      const queryClient = new QueryClient()
      install(queryClient, storage, {
        shouldDehydrateMutation: (mutation) => mutation.state.isPaused,
      })
      await pauseMutation(queryClient, () => Promise.resolve())
      await waitForSave()
      expect(savedState(storage).mutations).toHaveLength(1)

      onlineManager.setOnline(true)
      await queryClient.resumePausedMutations()
      await waitForSave()

      expect(storage.getItem(USER_KEY)).toBeNull()
    })

    it('restores a selected mutation after a reload, to run once when resumed', async () => {
      const storage = new MemoryStorage()
      const options = { shouldDehydrateMutation: () => true }
      const first = new QueryClient()
      const uninstall = install(first, storage, options)
      await pauseMutation(first, () => Promise.resolve())
      await waitForSave()
      uninstall()

      const next = new QueryClient()
      const send = vi.fn((_variables: string) => Promise.resolve())
      next.setMutationDefaults(['send'], { mutationFn: send })
      install(next, storage, options)
      onlineManager.setOnline(true)
      await next.resumePausedMutations()

      expect(send.mock.calls.map(([variables]) => variables)).toEqual(['mutation-variables'])
    })

    it('does not touch the live client when it saves, so a mutation runs once', async () => {
      const storage = new MemoryStorage()
      const queryClient = new QueryClient()
      const send = vi.fn(() => Promise.resolve())
      install(queryClient, storage, { shouldDehydrateMutation: () => true })
      await pauseMutation(queryClient, send)

      for (const round of [1, 2, 3]) {
        queryClient.setQueryData(['unrelated'], round)
        const events: string[] = []
        const stops = [
          queryClient.getQueryCache().subscribe((event) => events.push(event.type)),
          queryClient.getMutationCache().subscribe((event) => events.push(event.type)),
        ]
        await waitForSave()
        for (const stop of stops) stop()

        expect(savedState(storage).mutations).toHaveLength(1)
        expect(events).toEqual([])
      }
      expect(queryClient.getMutationCache().getAll()).toHaveLength(1)

      onlineManager.setOnline(true)
      await queryClient.resumePausedMutations()
      expect(send).toHaveBeenCalledTimes(1)
    })

    it('stops watching mutations after uninstall', async () => {
      const storage = new MemoryStorage()
      const queryClient = new QueryClient()
      const uninstall = install(queryClient, storage, { shouldDehydrateMutation: () => true })

      uninstall()
      await pauseMutation(queryClient, () => Promise.resolve())
      await waitForSave()

      expect(storage.getItem(USER_KEY)).toBeNull()
      expect(queryClient.getMutationCache().hasListeners()).toBe(false)
    })
  })

  describe('reloads', () => {
    it('keeps a restored query that nothing has mounted, through a second reload', async () => {
      const storage = new MemoryStorage()
      const first = new QueryClient()
      const uninstallFirst = install(first, storage)
      await load(first, 'profile', { persist: true })
      await waitForSave()
      uninstallFirst()

      for (const reload of [1, 2]) {
        const next = new QueryClient()
        const uninstall = install(next, storage)
        expect(next.getQueryData(['profile'])).toBe('profile-data')

        const write = vi.spyOn(storage, 'setItem')
        next.setQueryData(['unrelated'], reload)
        await waitForSave()
        uninstall()

        expect(write).toHaveBeenCalledTimes(1)
        write.mockRestore()
        expect(savedNames(storage)).toEqual(['profile'])
      }
    })

    it.each([
      ['no version', {}],
      ['an older version', { version: 0 }],
      ['a newer version', { version: 2 }],
      ['a version of another type', { version: '1' }],
    ])('discards an envelope with %s on install', (_name, envelope) => {
      const storage = new MemoryStorage()
      storage.setItem(USER_KEY, createPersistedBlob(['old'], 'old-data', envelope))
      const queryClient = new QueryClient()

      install(queryClient, storage)

      expect(queryClient.getQueryCache().getAll()).toEqual([])
      expect(storage.getItem(USER_KEY)).toBeNull()
    })

    it("leaves other users' old data until they sign in or the host clears it", () => {
      const storage = new MemoryStorage()
      for (const user of ['user-1', 'user-2', 'user-3']) {
        storage.setItem(`pq:${user}`, createPersistedBlob(['old'], 'old-data', {}))
      }

      install(new QueryClient(), storage)
      expect(storage.getItem('pq:user-1')).toBeNull()
      expect(storage.getItem('pq:user-2')).toContain('old-data')

      install(new QueryClient(), storage, { userId: 'user-2' })
      expect(storage.getItem('pq:user-2')).toBeNull()
      expect(storage.getItem('pq:user-3')).toContain('old-data')

      clearPersistedCache({ storage })
      expect(storage.length).toBe(0)
    })
  })

  describe('nothing to save', () => {
    it('writes nothing when no query is opted in', async () => {
      const storage = new MemoryStorage()
      const write = vi.spyOn(storage, 'setItem')
      const queryClient = new QueryClient()
      install(queryClient, storage)

      await load(queryClient, 'no-meta')
      await waitForSave()

      expect(write).not.toHaveBeenCalled()
    })

    it("removes this user's entry, and only that, when the last opted-in query is gone", async () => {
      const storage = new MemoryStorage()
      const otherUser = createPersistedBlob(['profile'], 'other-data')
      storage.setItem('pq:user-2', otherUser)
      const queryClient = new QueryClient()
      install(queryClient, storage)
      await load(queryClient, 'profile', { persist: true })
      await load(queryClient, 'no-meta')
      await waitForSave()
      expect(savedNames(storage)).toEqual(['profile'])

      queryClient.removeQueries({ queryKey: ['profile'] })
      await waitForSave()

      expect(storage.getItem(USER_KEY)).toBeNull()
      expect(storage.getItem('pq:user-2')).toBe(otherUser)
    })

    it('removes a query from storage when TanStack garbage-collects it', async () => {
      const storage = new MemoryStorage()
      const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: 1000 } } })
      install(queryClient, storage)
      await load(queryClient, 'profile', { persist: true })
      await waitForSave()
      expect(savedNames(storage)).toEqual(['profile'])

      await vi.advanceTimersByTimeAsync(1000)
      await waitForSave()

      expect(storage.getItem(USER_KEY)).toBeNull()
    })

    it('drops the oldest queries first when the envelope is over maxBytes', async () => {
      const storage = new MemoryStorage()
      const queryClient = new QueryClient()
      install(queryClient, storage, { maxBytes: 700 })

      await load(queryClient, 'older', { persist: true })
      await vi.advanceTimersByTimeAsync(1)
      await load(queryClient, 'newer', { persist: true })
      await waitForSave()

      expect(savedNames(storage)).toEqual(['newer'])
    })

    it.each([
      ['queries', undefined],
      ['mutations', () => true],
    ])('removes the entry when the %s do not fit in maxBytes', async (_name, filter) => {
      const storage = new MemoryStorage()
      storage.setItem(USER_KEY, createPersistedBlob(['old'], 'old-data'))
      const write = vi.spyOn(storage, 'setItem')
      const queryClient = new QueryClient()
      install(queryClient, storage, {
        maxBytes: 200,
        ...(filter ? { shouldDehydrateMutation: filter } : {}),
      })

      await load(queryClient, 'large', { persist: true })
      await pauseMutation(queryClient, () => Promise.resolve(), 'v'.repeat(200))
      await waitForSave()

      expect(write).not.toHaveBeenCalled()
      expect(storage.getItem(USER_KEY)).toBeNull()
    })
  })

  it('leaves nothing behind after uninstall, clear and clearPersistedCache at sign-out', async () => {
    const storage = new MemoryStorage()
    const queryClient = new QueryClient()
    const uninstall = install(queryClient, storage)
    await load(queryClient, 'profile', { persist: true })
    await waitForSave()
    expect(storage.length).toBe(1)
    await load(queryClient, 'profile', { persist: true })

    uninstall()
    queryClient.clear()
    clearPersistedCache({ storage })
    await waitForSave()

    expect(storage.length).toBe(0)
  })

  it('drops a save that is already under way at sign-out', async () => {
    const storage = new MemoryStorage()
    const queryClient = new QueryClient()
    const uninstall = install(queryClient, storage)
    await load(queryClient, 'profile', { persist: true })
    const write = vi.spyOn(storage, 'setItem')
    const dehydrated = vi.spyOn(JSON, 'stringify')
    await vi.advanceTimersByTimeAsync(SAVE_MS)
    expect(dehydrated).toHaveBeenCalled() // the save has started
    expect(write).not.toHaveBeenCalled() // and has not reached storage

    uninstall()
    queryClient.clear()
    clearPersistedCache({ storage })
    await waitForSave()

    expect(storage.length).toBe(0)
  })
})
