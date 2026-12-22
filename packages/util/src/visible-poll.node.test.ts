import { afterEach, describe, expect, it, vi } from 'vitest'

// The default Node environment has no `document`, as in a server render or a worker.
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules() })

describe('visible poll without a document', () => {
  it('imports without reading a browser global', async () => {
    const read = vi.fn()
    const names = ['document', 'window', 'navigator'] as const
    const saved = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
    for (const name of names) Object.defineProperty(globalThis, name, { configurable: true, get: () => read(name) })
    try {
      vi.resetModules()
      expect(await import('./visible-poll')).toHaveProperty('createVisiblePoll')
      expect(read).not.toHaveBeenCalled()
    } finally {
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor)
        else Reflect.deleteProperty(globalThis, name)
      }
    }
  })

  it('returns an inert handle: no timer, no run, not even for immediate or refresh', async () => {
    vi.useFakeTimers()
    const { createVisiblePoll } = await import('./visible-poll')
    const run = vi.fn()
    const own = createVisiblePoll(run, { intervalMs: 1000, immediate: true })
    own.refresh()
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(5000)
    expect(run).not.toHaveBeenCalled()
    expect(() => { own.stop(); own.stop() }).not.toThrow()
  })

  it('still refuses invalid options', async () => {
    const { createVisiblePoll } = await import('./visible-poll')
    expect(() => createVisiblePoll(vi.fn(), { intervalMs: 0 })).toThrow(RangeError)
  })
})
