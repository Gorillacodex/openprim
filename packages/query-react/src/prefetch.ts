import { useEffect, useMemo } from 'react'
import { useQueryClient, type QueryClient, type FetchQueryOptions, type QueryFunctionContext, type QueryKey, type DefaultError } from '@tanstack/react-query'
import { createPreloader, PreloadError, type Preloader, type PreloadTask } from '@openprim/util/preload'
import { createPreloadIntent, type PreloadIntentOptions } from '@openprim/util/preload/browser'

export interface PrefetchIntentHandlers {
  onPointerEnter(): void
  onPointerLeave(): void
  onFocus(): void
  onTouchStart(): void
}
export interface PrefetchIntentOptions extends PreloadIntentOptions { preloader?: Preloader }
export interface PrefetchContext { signal: AbortSignal }
export type PrefetchCallback = (queryClient: QueryClient, context: PrefetchContext) => unknown | PromiseLike<unknown>

// Intent-only defaults are scoped to the actual client and retain no completed key/value cache.
// Applications with explicit identity lifecycles pass their own coordinator instead.
const defaults = new WeakMap<QueryClient, Preloader>()
function forClient(client: QueryClient): Preloader {
  let preloader = defaults.get(client)
  if (!preloader) { preloader = createPreloader({ ready: true }); defaults.set(client, preloader) }
  return preloader
}

export function usePrefetchOnIntent(key: string, prefetch: PrefetchCallback, options: PrefetchIntentOptions = {}): PrefetchIntentHandlers {
  const client = useQueryClient()
  const preloader = options.preloader ?? forClient(client)
  const callback = useMemo(() => ({ current: prefetch }), [client, key, preloader])
  callback.current = prefetch
  const handlers = useMemo(() => createPreloadIntent(preloader, {
    key, run: (signal) => callback.current(client, { signal }),
  }, { hoverDelayMs: options.hoverDelayMs }), [client, key, preloader, callback, options.hoverDelayMs])
  useEffect(() => () => handlers.dispose(), [handlers])
  return handlers
}

/** Bind independent module/query tasks to a link without nested scheduler jobs. */
export function usePreloadIntent(preloader: Preloader, tasks: readonly PreloadTask[], options: PreloadIntentOptions = {}): PrefetchIntentHandlers {
  const intents = useMemo(() => tasks.map((task) => createPreloadIntent(preloader, task, options)), [preloader, tasks, options.hoverDelayMs])
  useEffect(() => () => { for (const intent of intents) intent.dispose() }, [intents])
  return useMemo(() => ({
    onPointerEnter() { for (const intent of intents) intent.onPointerEnter() },
    onPointerLeave() { for (const intent of intents) intent.onPointerLeave() },
    onFocus() { for (const intent of intents) intent.onFocus() },
    onTouchStart() { for (const intent of intents) intent.onTouchStart() },
  }), [intents])
}

/**
 * Runs a query function under the coordinator's signal as well as the query's own, and settles when the
 * coordinator cancels even if the function ignores its signal.
 *
 * Reading `signal` on TanStack's context tells it that the request can be aborted, and it then aborts the
 * request when the last screen using the query closes. So the context's `signal` is read only when the query
 * function reads it: never here, and not by spreading the context.
 */
async function runScoped<T, TQueryKey extends QueryKey>(
  owner: AbortSignal,
  context: QueryFunctionContext<TQueryKey>,
  run: (context: QueryFunctionContext<TQueryKey>) => T | Promise<T>,
): Promise<T> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  const sources: AbortSignal[] = []
  const follow = (signal: AbortSignal) => {
    sources.push(signal)
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', abort, { once: true })
  }
  follow(owner)
  const scoped = Object.defineProperties({}, {
    ...Object.getOwnPropertyDescriptors(context),
    signal: {
      enumerable: true,
      get() {
        if (sources.length === 1 && !controller.signal.aborted) follow(context.signal)
        return controller.signal
      },
    },
  }) as QueryFunctionContext<TQueryKey>
  let removeAbort = () => undefined
  try {
    const aborted = new Promise<never>((_resolve, reject) => {
      const fail = () => reject(new PreloadError('task-failed', 'Query preparation was canceled'))
      if (controller.signal.aborted) fail()
      else { controller.signal.addEventListener('abort', fail, { once: true }); removeAbort = () => { controller.signal.removeEventListener('abort', fail) } }
    })
    const work = Promise.resolve().then(() => {
      if (controller.signal.aborted) throw new PreloadError('task-failed', 'Query preparation was canceled')
      return run(scoped)
    })
    const result = await Promise.race([aborted, work])
    if (controller.signal.aborted) throw new PreloadError('task-failed', 'Query preparation was canceled')
    return result
  } finally {
    removeAbort()
    for (const signal of sources) signal.removeEventListener('abort', abort)
  }
}

/** Reuses the screen's actual QueryClient/key/options; never creates another data cache. */
export function createQueryPreloadTask<TQueryFnData, TError = DefaultError, TData = TQueryFnData, TQueryKey extends QueryKey = QueryKey>(
  queryClient: QueryClient,
  options: FetchQueryOptions<TQueryFnData, TError, TData, TQueryKey>,
): PreloadTask {
  if (!options || !Array.isArray(options.queryKey) || typeof options.queryFn !== 'function') throw new PreloadError('invalid-task', 'Query preparation requires an explicit query key and query function')
  const queryFn = options.queryFn
  const key = `query:${queryClient.defaultQueryOptions(options).queryHash}`
  return {
    key,
    run(signal) {
      if (signal.aborted) return Promise.reject(new PreloadError('task-failed', 'Query preparation was canceled'))
      return queryClient.fetchQuery({
        ...options,
        queryFn: (context) => runScoped(signal, context, queryFn),
      })
    },
  }
}
