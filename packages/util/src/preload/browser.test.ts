// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createPreloader } from '../preload'
import { bindPreloadIntent, createPreloadIntent, installPreloadPolicy, warmPreloads } from './browser'

const tick = async () => { for (let i = 0; i < 5; i++) await Promise.resolve() }
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('browser preloading bindings', () => {
  it('cancels a brief hover, prepares focus immediately, and cleans up native bindings', async () => {
    vi.useFakeTimers()
    const p = createPreloader({ ready: true }), run = vi.fn(async () => undefined), link = document.createElement('a')
    const dispose = bindPreloadIntent(link, p, { key: 'link', run })
    link.dispatchEvent(new Event('pointerenter')); link.dispatchEvent(new Event('pointerleave'))
    await vi.advanceTimersByTimeAsync(100); expect(run).not.toHaveBeenCalled()
    link.dispatchEvent(new Event('focus')); await tick(); expect(run).toHaveBeenCalledOnce()
    dispose(); link.dispatchEvent(new Event('touchstart')); await tick(); expect(run).toHaveBeenCalledOnce(); p.dispose()
  })
  it('focus/touch coalesce pending work and bindings can be reattached after effect cleanup', async () => {
    vi.useFakeTimers()
    const p = createPreloader({ ready: true }), run = vi.fn(async () => undefined)
    const intent = createPreloadIntent(p, { key: 'same', run })
    intent.onPointerEnter(); intent.dispose(); await vi.advanceTimersByTimeAsync(100); expect(run).not.toHaveBeenCalled()
    intent.onTouchStart(); intent.onFocus(); await tick(); expect(run).toHaveBeenCalledOnce(); intent.dispose(); p.dispose()
  })
  it('respects data-saver/connection changes and leaves explicit navigation available', async () => {
    const connection = Object.assign(new EventTarget(), { saveData: true, effectiveType: '4g' })
    Object.defineProperty(navigator, 'connection', { configurable: true, value: connection })
    const p = createPreloader({ ready: true }), run = vi.fn(async () => undefined)
    const cleanup = installPreloadPolicy(p)
    const h = p.schedule({ key: 'later', run }); await tick(); expect(run).not.toHaveBeenCalled()
    expect(await p.schedule({ key: 'actual-click', run }, 'navigation').done).toEqual({ status: 'ready' })
    connection.saveData = false; connection.dispatchEvent(new Event('change')); await h.done; expect(run).toHaveBeenCalledTimes(2)
    cleanup(); p.dispose(); Reflect.deleteProperty(navigator, 'connection')
  })
  it('pauses when hidden/offline and resumes on supported events', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const p = createPreloader({ ready: true }), run = vi.fn(async () => undefined), cleanup = installPreloadPolicy(p)
    const h = p.schedule({ key: 'resume', run }); await tick(); expect(run).not.toHaveBeenCalled()
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible'); document.dispatchEvent(new Event('visibilitychange'))
    await tick(); expect(run).not.toHaveBeenCalled()
    online.mockReturnValue(true); window.dispatchEvent(new Event('online')); await h.done; expect(run).toHaveBeenCalledOnce(); cleanup(); p.dispose()
  })
  it('contains a denied connection hint and supports missing idle APIs', async () => {
    vi.useFakeTimers()
    Object.defineProperty(navigator, 'connection', { configurable: true, get() { throw Error('denied') } })
    const p = createPreloader({ ready: true }), run = vi.fn(async () => undefined), cleanup = installPreloadPolicy(p)
    const cancel = warmPreloads(p, [{ key: 'warm', run }], { delayMs: 10 })
    await vi.advanceTimersByTimeAsync(20); expect(run).toHaveBeenCalledOnce(); cancel(); cleanup(); p.dispose(); Reflect.deleteProperty(navigator, 'connection')
  })
  it('cancels warmup before admission, and never submits from a late idle callback', async () => {
    vi.useFakeTimers()
    let idleCallback!: () => void
    const request = vi.fn((callback: () => void) => { idleCallback = callback; return 7 })
    Object.defineProperty(window, 'requestIdleCallback', { configurable: true, value: request })
    Object.defineProperty(window, 'cancelIdleCallback', { configurable: true, value: vi.fn() })
    const p = createPreloader({ ready: true }), run = vi.fn(async () => undefined)
    const cleanup = warmPreloads(p, [{ key: 'idle', run }], { delayMs: 10 })
    await vi.advanceTimersByTimeAsync(11); cleanup(); idleCallback(); await tick(); expect(run).not.toHaveBeenCalled()
    expect(window.cancelIdleCallback).toHaveBeenCalledWith(7); p.dispose()
    Reflect.deleteProperty(window, 'requestIdleCallback'); Reflect.deleteProperty(window, 'cancelIdleCallback')
  })
  it('validates scheduling delays without a page-specific assumption', () => {
    const p = createPreloader()
    expect(() => createPreloadIntent(p, { key: 'a', run() {} }, { hoverDelayMs: -1 })).toThrow()
    expect(() => warmPreloads(p, [], { delayMs: NaN })).toThrow()
    p.dispose()
  })
})
