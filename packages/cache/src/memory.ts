import type { CacheBackend } from './index.js'
import type { RefreshLock } from './shared.js'

/**
 * Isolate-local in-memory backend for dev, test, and fallback use only.
 * Unbounded growth (no LRU/size cap in v1) and evaporates on restart — not a
 * production cache.
 */
export function createMemoryBackend(): CacheBackend {
  const store = new Map<string, { value: string; expiresAt?: number }>()

  return {
    async get(key) {
      const entry = store.get(key)
      if (!entry) return undefined
      if (entry.expiresAt !== undefined && entry.expiresAt <= Date.now()) {
        store.delete(key)
        return undefined
      }
      return entry.value
    },

    async set(key, value, ttlSeconds) {
      const expiresAt =
        ttlSeconds !== undefined ? Date.now() + ttlSeconds * 1000 : undefined
      store.set(key, { value, expiresAt })
    },

    async del(key) {
      store.delete(key)
    },
  }
}

/** Refresh lock for one process: tests and development. It locks nothing between processes. */
export function createMemoryRefreshLock(): RefreshLock {
  const held = new Map<string, { token: string; expiresAt: number }>()

  return {
    async acquire(key, token, ttlMs) {
      const current = held.get(key)
      if (current !== undefined && current.expiresAt > Date.now()) return false
      held.set(key, { token, expiresAt: Date.now() + ttlMs })
      return true
    },

    async release(key, token) {
      if (held.get(key)?.token === token) held.delete(key)
    },
  }
}
