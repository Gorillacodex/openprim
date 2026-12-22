import type { Redis } from 'ioredis'
import type { CacheBackend } from './index.js'
import type { RefreshLock } from './shared.js'

export function createRedisBackend(client: Redis): CacheBackend {
  return {
    async get(key) {
      const value = await client.get(key)
      return value ?? undefined
    },

    async set(key, value, ttlSeconds) {
      if (ttlSeconds !== undefined) {
        await client.set(key, value, 'EX', ttlSeconds)
        return
      }
      await client.set(key, value)
    },

    async del(key) {
      await client.del(key)
    },
  }
}

/** GET and DEL run as one step, so the lock cannot change hands between the comparison and the delete. */
const RELEASE_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0`

/**
 * Refresh lock on one Redis primary: `SET key token PX ttl NX`, and a compare-and-delete script. A failover can lose the
 * lock, which costs one more load.
 */
export function createRedisRefreshLock(client: Redis): RefreshLock {
  return {
    async acquire(key, token, ttlMs) {
      return (await client.set(key, token, 'PX', ttlMs, 'NX')) === 'OK'
    },

    async release(key, token) {
      await client.eval(RELEASE_SCRIPT, 1, key, token)
    },
  }
}
