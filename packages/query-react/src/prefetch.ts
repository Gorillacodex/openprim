import { useEffect, useMemo } from 'react'
import { useQueryClient, type QueryClient, type FetchQueryOptions, type QueryKey, type DefaultError } from '@tanstack/react-query'
import { createPreloader, PreloadError, type Preloader, type PreloadTask } from '@platform-modules/util/preload'
import { createPreloadIntent, type PreloadIntentOptions } from '@platform-modules/util/preload/browser'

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

/** Settles on either cancellation source even if the source query ignores its signal. */
async function runScoped<T>(sources: readonly AbortSignal[], run: (signal: AbortSignal) => T | Promise<T>): Promise<T> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  for (const signal of sources) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', abort, { once: true })
  }
  let removeAbort = () => undefined
  try {
    const aborted = new Promise<never>((_resolve, reject) => {
      const fail = () => reject(new PreloadError('task-failed', 'Query preparation was canceled'))
      if (controller.signal.aborted) fail()
      else { controller.signal.addEventListener('abort', fail, { once: true }); removeAbort = () => { controller.signal.removeEventListener('abort', fail) } }
    })
    const work = Promise.resolve().then(() => {
      if (controller.signal.aborted) throw new PreloadError('task-failed', 'Query preparation was canceled')
      return run(controller.signal)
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
        queryFn: (context) => runScoped([signal, context.signal], (combined) => queryFn({ ...context, signal: combined })),
      })
    },
  }
}
