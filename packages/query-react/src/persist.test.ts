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
  state: Record<string, unknown> = {},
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
            ...state,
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

function savedNames(storage: SyncStorageLike, key = USER_KEY): unknown[] {
  return savedState(storage, key).queries.map((query) => query.queryKey[0])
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

  it('builds the key installPersistence uses with a custom prefix', async () => {
    const storage = new MemoryStorage()
    const queryClient = new QueryClient()
    install(queryClient, storage, { keyPrefix: ' shop ' })
    await load(queryClient, 'profile', { persist: true })
    await waitForSave()

    expect(persistKeyForUser('user-1', ' shop ')).toBe('shop:user-1')
    expect(savedNames(storage, persistKeyForUser('user-1', ' shop '))).toEqual(['profile'])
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

    await load(queryClient, 'todos', { persist: true })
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

  describe('clearing one user', () => {
    const KEYS = ['pq:user-1', 'pq:user-2', 'pq:anon', 'shop:user-1']
    const clear = (options: Parameters<typeof clearPersistedCache>[0]) => {
      const storage = new MemoryStorage()
      for (const key of KEYS) storage.setItem(key, 'x')
      clearPersistedCache({ ...options, storage })
      return KEYS.filter((key) => storage.getItem(key) === null)
    }

    it('removes the entry of the given user only', () => {
      expect(clear({ userId: 'user-1' })).toEqual(['pq:user-1'])
      expect(clear({ userId: 'user-1', keyPrefix: 'shop' })).toEqual(['shop:user-1'])
      expect(clear({ userId: null })).toEqual(['pq:anon'])
    })

    it('removes every entry when the user is not known, or when asked to', () => {
      const all = ['pq:user-1', 'pq:user-2', 'pq:anon']
      expect(clear({ userId: undefined })).toEqual(all)
      expect(clear({ userId: 'user-1', allUsers: true })).toEqual(all)
    })

    it('removes the anonymous entry with allUsers: false alone', () => {
      expect(clear({ allUsers: false })).toEqual(['pq:anon'])
    })

    it('says so when the storage cannot list the entries of all users', () => {
      const values = new MemoryStorage()
      values.setItem('pq:user-1', 'x')
      const storage: SyncStorageLike = {
        getItem: (key) => values.getItem(key),
        setItem: (key, value) => values.setItem(key, value),
        removeItem: (key) => values.removeItem(key),
      }

      expect(() => clearPersistedCache({ storage })).toThrow(/userId/)
      expect(values.getItem('pq:user-1')).toBe('x')
      clearPersistedCache({ storage, userId: 'user-1' })
      expect(values.getItem('pq:user-1')).toBeNull()
    })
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

  describe('pending queries', () => {
    it('are not saved, also when the filter of the host accepts them', async () => {
      const storage = new MemoryStorage()
      const first = new QueryClient()
      const uninstall = install(first, storage, { maxAgeMs: Infinity, shouldDehydrateQuery: () => true })
      await load(first, 'profile')
      void first.fetchQuery({ queryKey: ['pending'], queryFn: () => new Promise<never>(() => undefined) })
      await waitForSave()
      uninstall()

      expect(savedNames(storage)).toEqual(['profile'])
      const next = new QueryClient()
      install(next, storage)
      expect(next.getQueryData(['profile'])).toBe('profile-data')
    })

    it('are skipped in an entry that has them, and the rest is restored', () => {
      const storage = new MemoryStorage()
      const entry = JSON.parse(createPersistedBlob(['profile'], 'profile-data')) as {
        clientState: { queries: unknown[] }
      }
      const pending = JSON.parse(createPersistedBlob(['pending'], undefined, {}, { status: 'pending' })) as typeof entry
      entry.clientState.queries.unshift({ ...(pending.clientState.queries[0] as object), promise: {} })
      storage.setItem(USER_KEY, JSON.stringify(entry))
      const queryClient = new QueryClient()

      install(queryClient, storage)

      expect(queryClient.getQueryCache().getAll().map((query) => query.queryKey)).toEqual([['profile']])
    })
  })

  describe('maxAgeMs', () => {
    const MAX_AGE_MS = 1000

    it('counts from when the data was fetched, however often it is saved', async () => {
      const storage = new MemoryStorage()
      const queryClient = new QueryClient()
      install(queryClient, storage, { maxAgeMs: MAX_AGE_MS })
      await load(queryClient, 'old', { persist: true })
      for (let elapsed = 0; elapsed < MAX_AGE_MS; elapsed += 100) {
        await waitForSave()
        expect(savedNames(storage)).toContain('old')
        await vi.advanceTimersByTimeAsync(100 - SAVE_MS * 2)
        await load(queryClient, 'fresh', { persist: true })
      }

      await vi.advanceTimersByTimeAsync(1)
      await load(queryClient, 'fresh', { persist: true })
      await waitForSave()

      expect(savedNames(storage)).toEqual(['fresh'])
      expect(queryClient.getQueryData(['old'])).toBe('old-data')
    })

    it.each([
      [MAX_AGE_MS, 'data'],
      [MAX_AGE_MS + 1, undefined],
    ])('restores data of %d ms as %s from an entry that was saved just now', (age, data) => {
      const storage = new MemoryStorage()
      const state = { dataUpdatedAt: Date.now() - age }
      storage.setItem(USER_KEY, createPersistedBlob(['profile'], 'data', undefined, state))
      const queryClient = new QueryClient()

      install(queryClient, storage, { maxAgeMs: MAX_AGE_MS })

      expect(queryClient.getQueryData(['profile'])).toBe(data)
      expect(storage.length).toBe(data === undefined ? 0 : 1)
    })

    it('removes an entry that nobody has saved for longer, with its mutations', async () => {
      const storage = new MemoryStorage()
      const options = { maxAgeMs: MAX_AGE_MS, shouldDehydrateMutation: () => true }
      const first = new QueryClient()
      const uninstall = install(first, storage, options)
      await pauseMutation(first, () => Promise.resolve())
      await waitForSave()
      uninstall()
      expect(savedState(storage).mutations).toHaveLength(1)

      await vi.advanceTimersByTimeAsync(MAX_AGE_MS)
      const next = new QueryClient()
      install(next, storage, options)

      expect(next.getMutationCache().getAll()).toEqual([])
      expect(storage.length).toBe(0)
    })

    it('does not drop a selected mutation that has waited longer, while the tab keeps saving', async () => {
      const storage = new MemoryStorage()
      const options = { maxAgeMs: MAX_AGE_MS, shouldDehydrateMutation: () => true }
      const first = new QueryClient()
      const uninstall = install(first, storage, options)
      await pauseMutation(first, () => Promise.resolve())
      await vi.advanceTimersByTimeAsync(MAX_AGE_MS * 2)
      first.setQueryData(['unrelated'], 1)
      await waitForSave()
      uninstall()

      const next = new QueryClient()
      install(next, storage, options)

      expect(next.getMutationCache().getAll()).toHaveLength(1)
    })
  })

  describe('throttleMs', () => {
    it('saves while events keep coming, at most once in that time', async () => {
      const storage = new MemoryStorage()
      const write = vi.spyOn(storage, 'setItem')
      const queryClient = new QueryClient()
      install(queryClient, storage)
      await load(queryClient, 'profile', { persist: true })
      for (let elapsed = 0; elapsed < SAVE_MS * 10; elapsed += 1) {
        queryClient.setQueryData(['ticker'], elapsed)
        await vi.advanceTimersByTimeAsync(1)
      }

      expect(savedNames(storage)).toEqual(['profile'])
      expect(write.mock.calls.length).toBeGreaterThanOrEqual(9)
      expect(write.mock.calls.length).toBeLessThanOrEqual(10)
    })
  })

  describe('failures', () => {
    const full = new Error('quota exceeded')

    it('reports a failed write, removes the older entry, and saves again when there is room', async () => {
      const storage = new MemoryStorage()
      const queryClient = new QueryClient()
      const onError = vi.fn()
      install(queryClient, storage, { onError })
      await load(queryClient, 'profile', { persist: true })
      await waitForSave()
      expect(onError).not.toHaveBeenCalled()

      const write = vi.spyOn(storage, 'setItem').mockImplementation(() => { throw full })
      await load(queryClient, 'large', { persist: true })
      await waitForSave()
      expect(onError.mock.calls).toEqual([[full]])
      expect(storage.getItem(USER_KEY)).toBeNull()

      write.mockRestore()
      queryClient.setQueryData(['unrelated'], 1)
      await waitForSave()
      expect(savedNames(storage)).toEqual(['profile', 'large'])
      expect(onError).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['the storage has no room for the queries', 'profile-data'],
      ['JSON cannot hold the data of a query', 1n],
    ])('keeps a selected mutation when %s', async (_name, data) => {
      const storage = new MemoryStorage()
      const queryClient = new QueryClient()
      const onError = vi.fn()
      install(queryClient, storage, { onError, shouldDehydrateMutation: () => true })
      await load(queryClient, 'profile', { persist: true })
      await pauseMutation(queryClient, () => Promise.resolve())
      await waitForSave()
      expect(savedNames(storage)).toEqual(['profile'])

      const setItem = storage.setItem.bind(storage)
      vi.spyOn(storage, 'setItem').mockImplementation((key, value) => {
        if (value.includes('profile-data')) throw full
        setItem(key, value)
      })
      queryClient.setQueryData(['profile'], data)
      await waitForSave()

      expect(savedState(storage).mutations.map(({ state }) => state.variables)).toEqual(['mutation-variables'])
      expect(savedNames(storage)).toEqual([])
      expect(onError).toHaveBeenCalledTimes(1)
      expect(onError).toHaveBeenCalledWith(typeof data === 'bigint' ? expect.any(TypeError) : full)
    })

    it('removes the older entry when the mutations do not fit either', async () => {
      const storage = new MemoryStorage()
      const queryClient = new QueryClient()
      const onError = vi.fn()
      install(queryClient, storage, { onError, shouldDehydrateMutation: () => true })
      await pauseMutation(queryClient, () => Promise.resolve())
      await waitForSave()
      expect(savedState(storage).mutations).toHaveLength(1)

      vi.spyOn(storage, 'setItem').mockImplementation(() => { throw full })
      queryClient.setQueryData(['unrelated'], 1)
      await waitForSave()

      expect(storage.getItem(USER_KEY)).toBeNull()
      expect(onError.mock.calls).toEqual([[full]])
    })

    it('reports a host filter that throws', async () => {
      const failure = new Error('filter failed')
      const storage = new MemoryStorage()
      const queryClient = new QueryClient()
      const onError = vi.fn()
      install(queryClient, storage, { onError, shouldDehydrateQuery: () => { throw failure } })
      await load(queryClient, 'profile')
      await waitForSave()
      expect(onError.mock.calls).toEqual([[failure]])
    })

    it('contains a storage that fails at everything and a hook that throws', async () => {
      const fail = () => { throw full }
      const onError = vi.fn(fail)
      const queryClient = new QueryClient()
      install(queryClient, { getItem: fail, setItem: fail, removeItem: fail }, { onError })
      expect(onError).toHaveBeenCalledTimes(1)
      await load(queryClient, 'profile', { persist: true })
      await waitForSave()
      expect(onError).toHaveBeenCalledTimes(2)
      expect(queryClient.getQueryData(['profile'])).toBe('profile-data')
    })

    it.each([
      ['is not JSON', '{not-json'],
      ['has the wrong shape', JSON.stringify({ version: 1, buster: 'build-1', timestamp: Date.now(), clientState: { queries: 1 } })],
    ])('removes and reports an entry that %s', (_name, entry) => {
      const storage = new MemoryStorage()
      storage.setItem(USER_KEY, entry)
      const onError = vi.fn()
      const queryClient = new QueryClient()
      install(queryClient, storage, { onError })
      expect(onError).toHaveBeenCalledTimes(1)
      expect(storage.getItem(USER_KEY)).toBeNull()
      expect(queryClient.getQueryCache().getAll()).toEqual([])
    })

    it('works without storage when the browser blocks localStorage', async () => {
      vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error('denied') })
      const queryClient = new QueryClient()
      const uninstall = installPersistence(queryClient, { userId: 'user-1', buster: 'build-1', throttleMs: SAVE_MS })
      await load(queryClient, 'profile', { persist: true })
      await waitForSave()
      uninstall()
      expect(() => clearPersistedCache()).not.toThrow()
      expect(queryClient.getQueryData(['profile'])).toBe('profile-data')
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

    it('discards an entry of another buster on install', () => {
      const storage = new MemoryStorage()
      storage.setItem(USER_KEY, createPersistedBlob(['old'], 'old-data'))
      const queryClient = new QueryClient()

      install(queryClient, storage, { buster: 'build-2' })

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

  it('writes during the save itself, so nothing is written after sign-out', async () => {
    const storage = new MemoryStorage()
    const queryClient = new QueryClient()
    const uninstall = install(queryClient, storage)
    await load(queryClient, 'profile', { persist: true })
    vi.advanceTimersByTime(SAVE_MS)
    expect(savedNames(storage)).toEqual(['profile'])

    uninstall()
    queryClient.clear()
    clearPersistedCache({ storage })
    await waitForSave()

    expect(storage.length).toBe(0)
  })
})
