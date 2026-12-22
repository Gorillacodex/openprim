import type { EdgeStore } from '../edge.js'

/** The part of a Worker's `ExecutionContext` this uses. */
export interface WaitUntilContext {
  waitUntil(promise: Promise<unknown>): void
}

/** What `createEdgeCache` needs from the runtime. */
export interface CloudflareEdge {
  store: EdgeStore
  background: (write: Promise<void>) => void
}

/**
 * The `store` and `background` of `createEdgeCache` on the Workers Cache API: `caches.default` or a cache from
 * `caches.open(name)`, and the `ExecutionContext` of the request. The context belongs to one request, so call this, and
 * `createEdgeCache`, in the fetch handler.
 */
export function cloudflareEdge(cache: EdgeStore, context: WaitUntilContext): CloudflareEdge {
  return { store: cache, background: (write) => context.waitUntil(write) }
}
