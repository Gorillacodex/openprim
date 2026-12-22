import { afterEach, describe, expect, it, vi } from 'vitest'

// The default Node environment has no `document`, as in a server render or a worker.
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

describe('document preload without a document', () => {
  it('imports without reading a browser global', async () => {
    const read = vi.fn()
    const names = ['document', 'window', 'navigator', 'location', 'Image', 'HTMLScriptElement', 'MutationObserver'] as const
    const saved = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
    for (const name of names) Object.defineProperty(globalThis, name, { configurable: true, get: () => read(name) })
    try {
      vi.resetModules()
      const { createDocumentPreload, SPECULATION_RULES } = await import('./document')
      createDocumentPreload().dispose()
      expect(SPECULATION_RULES).toContain('prefetch')
      expect(read).not.toHaveBeenCalled()
    } finally {
      for (const [name, descriptor] of saved) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor)
        else Reflect.deleteProperty(globalThis, name)
      }
    }
  })

  it('makes tasks that do nothing', async () => {
    const { createPreloader } = await import('../preload')
    const { createDocumentPreload, createImagePreloadTask } = await import('./document')
    const preloader = createPreloader({ ready: true }), prefetch = vi.fn(), choose = vi.fn(() => '/hero.jpg')
    const link = { href: 'https://example.com/a' } as HTMLAnchorElement
    const page = createDocumentPreload({ prefetch })
    expect(await preloader.schedule(page.task(link, choose)).done).toEqual({ status: 'ready' })
    expect(await preloader.schedule(createImagePreloadTask('/hero.jpg')).done).toEqual({ status: 'ready' })
    expect(prefetch).not.toHaveBeenCalled()
    expect(choose).not.toHaveBeenCalled()
    page.dispose()
  })
})
