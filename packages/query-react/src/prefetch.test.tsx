import React, { StrictMode } from 'react'
import { QueryClient, QueryClientProvider, queryOptions } from '@tanstack/react-query'
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPreloader } from '@platform-modules/util/preload'
import { createQueryPreloadTask, usePrefetchOnIntent, usePreloadIntent } from './prefetch'

const tick = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })
function wrapper(qc: QueryClient) { return function Wrapper({ children }: { children: React.ReactNode }) { return <QueryClientProvider client={qc}>{children}</QueryClientProvider> } }
afterEach(() => vi.useRealTimers())

describe('freshness-aware query preparation', () => {
  it('uses the real cache and refetches invalidated data instead of a forever Set', async () => {
    const qc = client(), p = createPreloader({ ready: true }), queryFn = vi.fn(async () => ({ value: 'ready' }))
    const options = queryOptions({ queryKey: ['list'], queryFn, staleTime: 60_000 })
    const task = createQueryPreloadTask(qc, options)
    await p.schedule(task).done; await p.schedule(task).done
    expect(queryFn).toHaveBeenCalledOnce(); expect(qc.getQueryData(['list'])).toEqual({ value: 'ready' })
    await qc.invalidateQueries({ queryKey: ['list'] })
    await p.schedule(task).done; expect(queryFn).toHaveBeenCalledTimes(2); p.dispose(); qc.clear()
  })
  it('contains failed warmups and retries on the next intent', async () => {
    const qc = client(), p = createPreloader({ ready: true })
    const queryFn = vi.fn().mockRejectedValueOnce(Error('offline')).mockResolvedValue('ready')
    const task = createQueryPreloadTask(qc, { queryKey: ['retry'], queryFn })
    expect((await p.schedule(task).done).status).toBe('failed')
    expect((await p.schedule(task).done).status).toBe('ready'); expect(queryFn).toHaveBeenCalledTimes(2); p.dispose(); qc.clear()
  })
  it('deduplicates a foreground query joining preparation and does not cancel it on link leave', async () => {
    const qc = client(), p = createPreloader({ ready: true })
    let resolve!: (value: string) => void
    const queryFn = vi.fn(() => new Promise<string>((done) => { resolve = done }))
    const options = queryOptions({ queryKey: ['shared'], queryFn, staleTime: 1000 })
    const h = p.schedule(createQueryPreloadTask(qc, options)); await tick()
    const demand = qc.fetchQuery(options); h.cancel(); resolve('value')
    expect(await demand).toBe('value'); expect(queryFn).toHaveBeenCalledOnce(); p.dispose(); qc.clear()
  })
  it('does not abort a preexisting foreground query when a speculative scope is cleared', async () => {
    const qc = client(), p = createPreloader({ ready: true })
    let resolve!: (value: string) => void; let signal!: AbortSignal
    const options = queryOptions({ queryKey: ['foreground'], queryFn: ({ signal: current }) => { signal = current; return new Promise<string>((done) => { resolve = done }) } })
    const foreground = qc.fetchQuery(options)
    const prepared = p.schedule(createQueryPreloadTask(qc, options)); await tick(); p.clear()
    expect(signal.aborted).toBe(false); resolve('actual')
    expect(await foreground).toBe('actual'); expect(await prepared.done).toEqual({ status: 'canceled' }); qc.clear(); p.dispose()
  })
  it('blocks late old-identity results even from a query function that ignores abort', async () => {
    const qc = client(), p = createPreloader({ ready: true })
    let resolve!: (value: string) => void; let signal!: AbortSignal
    const queryFn = ({ signal: current }: { signal: AbortSignal }) => { signal = current; return new Promise<string>((done) => { resolve = done }) }
    const h = p.schedule(createQueryPreloadTask(qc, { queryKey: ['private'], queryFn })); await tick()
    p.clear(); expect(signal.aborted).toBe(true); resolve('previous-user')
    await h.done; await tick(); expect(qc.getQueryData(['private'])).toBeUndefined(); p.dispose(); qc.clear()
  })
  it('honors the actual custom query hash function', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { queryKeyHashFn: () => 'shared-hash', retry: false } } })
    const task = createQueryPreloadTask(qc, { queryKey: ['data'], queryFn: async () => 'x' })
    expect(task.key).toBe('query:shared-hash'); qc.clear()
  })
})

describe('usePrefetchOnIntent', () => {
  it('never suppresses equal keys from different QueryClients', async () => {
    const a = client(), b = client(), run = vi.fn(async () => undefined)
    const first = renderHook(() => usePrefetchOnIntent('same', run), { wrapper: wrapper(a) })
    const second = renderHook(() => usePrefetchOnIntent('same', run), { wrapper: wrapper(b) })
    first.result.current.onFocus(); second.result.current.onFocus(); await tick()
    expect(run).toHaveBeenCalledTimes(2); first.unmount(); second.unmount(); a.clear(); b.clear()
  })
  it('updates callbacks and rechecks a completed key on later focus', async () => {
    const qc = client(), first = vi.fn(async () => undefined), next = vi.fn(async () => undefined)
    const hook = renderHook(({ callback }) => usePrefetchOnIntent('key', callback), { wrapper: wrapper(qc), initialProps: { callback: first } })
    hook.result.current.onFocus(); await tick(); hook.rerender({ callback: next }); hook.result.current.onFocus(); await tick()
    expect(first).toHaveBeenCalledOnce(); expect(next).toHaveBeenCalledOnce(); hook.unmount(); qc.clear()
  })
  it('cancels old-key hover timers, brief passes and unmounts', async () => {
    vi.useFakeTimers()
    const qc = client(), run = vi.fn(async () => undefined)
    const hook = renderHook(({ key }) => usePrefetchOnIntent(key, run), { wrapper: wrapper(qc), initialProps: { key: 'old' } })
    hook.result.current.onPointerEnter(); hook.rerender({ key: 'new' }); await vi.advanceTimersByTimeAsync(90); expect(run).not.toHaveBeenCalled()
    hook.result.current.onPointerEnter(); hook.result.current.onPointerLeave(); await vi.advanceTimersByTimeAsync(90); expect(run).not.toHaveBeenCalled()
    hook.result.current.onPointerEnter(); hook.unmount(); await vi.advanceTimersByTimeAsync(90); expect(run).not.toHaveBeenCalled(); qc.clear()
  })
  it('works after Strict Mode cleanup and explicit readiness gating', async () => {
    const qc = client(), p = createPreloader(), run = vi.fn(async () => undefined)
    const hook = renderHook(() => usePrefetchOnIntent('strict', run, { preloader: p }), {
      wrapper: ({ children }) => <StrictMode><QueryClientProvider client={qc}>{children}</QueryClientProvider></StrictMode>,
    })
    act(() => hook.result.current.onTouchStart()); await tick(); expect(run).not.toHaveBeenCalled()
    act(() => p.setReady(true)); await tick(); expect(run).toHaveBeenCalledOnce(); hook.unmount(); p.dispose(); qc.clear()
  })
})


describe('usePreloadIntent', () => {
  it('schedules separate resources under the concurrency limit without a QueryClient provider', async () => {
    const preloader = createPreloader({ ready: true, concurrency: 1 })
    let release!: () => void
    const code = vi.fn(() => new Promise<void>((done) => { release = done }))
    const data = vi.fn(async () => undefined)
    const tasks = [{ key: 'module', run: code }, { key: 'data', run: data }]
    const hook = renderHook(() => usePreloadIntent(preloader, tasks))
    hook.result.current.onFocus(); await tick()
    expect(code).toHaveBeenCalledOnce(); expect(data).not.toHaveBeenCalled()
    release(); await tick(); expect(data).toHaveBeenCalledOnce()
    hook.unmount(); preloader.dispose()
  })
})
