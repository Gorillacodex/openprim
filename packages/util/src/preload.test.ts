import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPreloader, isPreloadError, type PreloadTask } from './preload'

const tick = async () => { for (let i = 0; i < 6; i++) await Promise.resolve() }
function deferred() { let resolve!: () => void; const promise = new Promise<void>((done) => { resolve = done }); return { promise, resolve } }
const task = (key: string, run: PreloadTask['run'] = vi.fn(async () => undefined)): PreloadTask => ({ key, run })
afterEach(() => vi.useRealTimers())

describe('createPreloader', () => {
  it('starts no speculation before readiness and caps active work', async () => {
    const p = createPreloader({ concurrency: 1 })
    const gate = deferred(), run = vi.fn(() => gate.promise)
    const a = p.schedule(task('a', run)), b = p.schedule(task('b'))
    await tick(); expect(run).not.toHaveBeenCalled(); expect(p.stats()).toMatchObject({ queued: 2, running: 0 })
    p.setReady(true); await tick(); expect(run).toHaveBeenCalledOnce(); expect(p.stats()).toMatchObject({ queued: 1, running: 1 })
    gate.resolve(); expect(await a.done).toEqual({ status: 'ready' }); expect(await b.done).toEqual({ status: 'ready' }); p.dispose()
  })
  it('coalesces active keys but does not mistake previous success for freshness', async () => {
    const p = createPreloader({ ready: true }), gate = deferred(), run = vi.fn(() => gate.promise)
    const a = p.schedule(task('shared', run)), b = p.schedule(task('shared', run))
    await tick(); expect(run).toHaveBeenCalledOnce(); gate.resolve(); await Promise.all([a.done, b.done])
    await p.schedule(task('shared', run)).done
    expect(run).toHaveBeenCalledTimes(2); expect(p.stats()).toMatchObject({ queued: 0, running: 0 }); p.dispose()
  })
  it('promotes intent above background and preserves FIFO between peers', async () => {
    const p = createPreloader({ concurrency: 1 }), order: string[] = []
    for (const key of ['a', 'b', 'c']) p.schedule(task(key, vi.fn(async () => { order.push(key) })))
    const last = p.schedule(task('c'), 'intent')
    p.setReady(true); await last.done; await tick(); expect(order).toEqual(['c', 'a', 'b']); p.dispose()
  })
  it('navigation bypasses paused readiness and occupied speculative capacity', async () => {
    const p = createPreloader({ concurrency: 1 }), run = vi.fn(async () => undefined)
    p.setAllowed(false)
    const queued = p.schedule(task('wanted', run))
    const active = p.schedule(task('wanted', run), 'navigation')
    expect(await active.done).toEqual({ status: 'ready' }); await queued.done; expect(run).toHaveBeenCalledOnce(); p.dispose()
  })
  it('bounds the queue and evicts only strictly lower-priority queued work', async () => {
    const p = createPreloader({ maxQueued: 1 })
    const low = p.schedule(task('background'))
    expect(await p.schedule(task('other')).done).toEqual({ status: 'skipped', reason: 'queue-full' })
    const intent = p.schedule(task('important'), 'intent')
    expect(await low.done).toEqual({ status: 'skipped', reason: 'queue-full' })
    p.setReady(true); expect(await intent.done).toEqual({ status: 'ready' }); p.dispose()
  })
  it('releases one queued interest without canceling another caller', async () => {
    const p = createPreloader(), run = vi.fn(async () => undefined)
    const a = p.schedule(task('same', run)), b = p.schedule(task('same', run))
    a.cancel(); expect(await a.done).toEqual({ status: 'canceled' }); p.setReady(true)
    expect(await b.done).toEqual({ status: 'ready' }); expect(run).toHaveBeenCalledOnce(); p.dispose()
  })
  it('pointer leave cannot abort already-started work that a foreground screen may share', async () => {
    const p = createPreloader({ ready: true }), gate = deferred()
    let signal!: AbortSignal
    const handle = p.schedule({ key: 'started', run(s) { signal = s; return gate.promise } })
    await tick(); handle.cancel(); expect(signal.aborted).toBe(false); expect(await handle.done).toEqual({ status: 'canceled' })
    gate.resolve(); await tick(); expect(p.stats().running).toBe(0); p.dispose()
  })
  it('cancels a queued task when all interests leave', async () => {
    const p = createPreloader(), run = vi.fn(async () => undefined)
    const h = p.schedule(task('never', run)); h.cancel(); p.setReady(true); await tick()
    expect(run).not.toHaveBeenCalled(); expect(p.stats().queued).toBe(0); p.dispose()
  })
  it('contains sync and async failures and permits another attempt', async () => {
    const p = createPreloader({ ready: true })
    const bad = await p.schedule({ key: 'retry', run() { throw Error('offline') } }).done
    expect(bad.status).toBe('failed'); if (bad.status === 'failed') expect(isPreloadError(bad.error)).toBe(true)
    expect(await p.schedule(task('retry')).done).toEqual({ status: 'ready' })
    expect((await p.schedule({ key: 'async', run: () => Promise.reject(Error('offline')) }).done).status).toBe('failed'); p.dispose()
  })
  it('aborts and settles deadlines without allowing late completion to resurrect state', async () => {
    vi.useFakeTimers()
    const p = createPreloader({ ready: true, timeoutMs: 50 }), gate = deferred()
    let signal!: AbortSignal
    const h = p.schedule({ key: 'slow', run(s) { signal = s; return gate.promise } })
    await tick(); await vi.advanceTimersByTimeAsync(51)
    expect(await h.done).toMatchObject({ status: 'failed', error: { code: 'timeout' } }); expect(signal.aborted).toBe(true)
    gate.resolve(); await tick(); expect(p.stats().running).toBe(0); expect(vi.getTimerCount()).toBe(0); p.dispose()
  })
  it('clear cancels the old generation but allows reuse; dispose is terminal', async () => {
    const p = createPreloader({ ready: true }), gate = deferred()
    let signal!: AbortSignal
    const old = p.schedule({ key: 'a', run(s) { signal = s; return gate.promise } }); await tick(); p.clear()
    expect(signal.aborted).toBe(true); expect(await old.done).toEqual({ status: 'canceled' })
    const fresh = p.schedule(task('a')); gate.resolve(); expect(await fresh.done).toEqual({ status: 'ready' })
    p.dispose(); p.dispose(); expect(await p.schedule(task('a')).done).toEqual({ status: 'skipped', reason: 'disposed' })
  })
  it('isolates observer errors and validates exported option/task boundaries', async () => {
    expect(() => createPreloader({ concurrency: 0 })).toThrowError(expect.objectContaining({ code: 'invalid-options' }))
    expect(() => createPreloader({ maxQueued: Infinity })).toThrowError(expect.objectContaining({ code: 'invalid-options' }))
    const p = createPreloader({ ready: true, onEvent() { throw Error('telemetry') } })
    expect(() => p.schedule(task(' '))).toThrowError(expect.objectContaining({ code: 'invalid-task' }))
    expect(await p.schedule(task('fine')).done).toEqual({ status: 'ready' }); p.dispose()
    expect(isPreloadError({ name: 'PreloadError', code: 'timeout', message: 'late' })).toBe(true)
    expect(isPreloadError({ name: 'PreloadError', code: 'random' })).toBe(false)
  })
})
