import { sharedMaxAge } from '@openprim/util/http-cache-headers'
import type { EdgeStore } from '../edge.js'

export interface MemoryEdgeStoreOptions {
  /** How many pages to keep. When it is full, the page stored first is dropped. */
  maxEntries: number
  /** Milliseconds since the epoch; default `Date.now`. */
  now?: (() => number) | undefined
}

interface Entry {
  body: ArrayBuffer
  init: { status: number; statusText: string; headers: Headers }
  expiresAt: number
}

/** Edge store in the memory of one process: tests and development. It bounds the number of pages, not their size. */
export function createMemoryEdgeStore({ maxEntries, now = () => Date.now() }: MemoryEdgeStoreOptions): EdgeStore {
  if (!Number.isInteger(maxEntries) || maxEntries < 1) {
    throw new RangeError('maxEntries must be a whole number of at least 1')
  }
  const entries = new Map<string, Entry>()

  return {
    async match({ url }) {
      const entry = entries.get(url)
      if (entry === undefined) return undefined
      if (entry.expiresAt <= now()) {
        entries.delete(url)
        return undefined
      }
      return new Response(entry.body, entry.init)
    },

    async put({ url }, response) {
      const { status, statusText, headers } = response
      const maxAge = sharedMaxAge(headers)
      if (maxAge === null) throw new TypeError('The response names no shared lifetime')
      const body = await response.arrayBuffer()
      entries.delete(url)
      entries.set(url, { body, init: { status, statusText, headers }, expiresAt: now() + maxAge * 1000 })
      for (const oldest of entries.keys()) {
        if (entries.size <= maxEntries) break
        entries.delete(oldest)
      }
    },
  }
}
