// @vitest-environment jsdom
import { createHash } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPreloader, type Preloader, type PreloaderOptions, type PreloadTask } from '../preload'
import { bindPreloadIntent } from './browser'
import {
  createDocumentPreload, createImagePreloadTask, PREFETCH_ATTRIBUTE, SPECULATION_RULES,
  type DocumentPreload, type DocumentPreloadOptions, type PreloadImage,
} from './document'

const ORIGIN = location.origin
const pages: DocumentPreload[] = []
const preloaders: Preloader[] = []
/** The image elements the module made, newest last. `atSrc` is what was set on one when its src was. */
let images: Array<{ element: HTMLImageElement; atSrc: Record<string, string | null> }>

function preloader(options: PreloaderOptions = {}): Preloader {
  const created = createPreloader({ ready: true, ...options })
  preloaders.push(created)
  return created
}
function documentPreload(options?: DocumentPreloadOptions): DocumentPreload {
  const created = createDocumentPreload(options)
  pages.push(created)
  return created
}
function link(href: string | null, attributes: Record<string, string> = {}): HTMLAnchorElement {
  const element = document.createElement('a')
  if (href !== null) element.setAttribute('href', href)
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value)
  document.body.append(element)
  return element
}
const run = (task: PreloadTask, scheduler = preloader()) => scheduler.schedule(task, 'intent').done
const tick = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }
const isMarked = (element: Element) => element.hasAttribute(PREFETCH_ATTRIBUTE)
const ruleScripts = () => [...document.querySelectorAll('script[type="speculationrules"]')]
const lastImage = () => images.at(-1)!.element
function supportRules(supports: (type: string) => boolean = (type) => type === 'speculationrules'): void {
  Object.defineProperty(HTMLScriptElement, 'supports', { configurable: true, value: supports })
}

beforeEach(() => {
  history.replaceState(null, '', '/current?tab=1')
  images = []
  vi.stubGlobal('Image', function () {
    const element = document.createElement('img')
    const record = { element, atSrc: {} }
    Object.defineProperty(element, 'src', {
      set(value: string) {
        record.atSrc = Object.fromEntries(['srcset', 'sizes', 'crossorigin'].map((name) => [name, element.getAttribute(name)]))
        element.setAttribute('src', value)
      },
    })
    images.push(record)
    return element
  })
})
afterEach(() => {
  for (const created of preloaders.splice(0)) created.dispose()
  for (const created of pages.splice(0)) created.dispose()
  Reflect.deleteProperty(HTMLScriptElement, 'supports')
  document.head.replaceChildren()
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('the speculation rule', () => {
  it('is a fixed text: hosts allow it in their CSP by this hash', () => {
    expect(createHash('sha256').update(SPECULATION_RULES).digest('base64')).toBe('zTTFvPh+1R01OvtbCciOghNLjSWaFHtY5rZx0S5KU40=')
    expect(JSON.parse(SPECULATION_RULES)).toEqual({
      prefetch: [{ source: 'document', where: { selector_matches: `a[${PREFETCH_ATTRIBUTE}]` }, eagerness: 'immediate' }],
    })
  })

  it('is installed once, with its exact text, and only prepared links are marked', async () => {
    supportRules()
    const prefetch = vi.fn(), page = documentPreload({ prefetch })
    const first = link('/a'), second = link('/b'), idle = link('/c')
    page.task(idle)
    expect(ruleScripts()).toHaveLength(0)
    expect(await run(page.task(first))).toEqual({ status: 'ready' })
    await run(page.task(second))
    expect(ruleScripts().map((script) => script.textContent)).toEqual([SPECULATION_RULES])
    expect(ruleScripts()[0]!.hasAttribute('nonce')).toBe(false)
    expect([first, second, idle].map(isMarked)).toEqual([true, true, false])
    expect(prefetch).not.toHaveBeenCalled()
  })

  it('carries the nonce when there is one', async () => {
    supportRules()
    await run(documentPreload({ nonce: 'abc123' }).task(link('/a')))
    expect((ruleScripts()[0] as HTMLScriptElement).nonce).toBe('abc123')
  })

  it('is shared by instances and leaves with the last one', async () => {
    supportRules()
    const one = documentPreload(), two = documentPreload()
    const first = link('/a'), second = link('/b')
    await run(one.task(first)); await run(two.task(second))
    expect(ruleScripts()).toHaveLength(1)
    one.dispose()
    expect([first, second].map(isMarked)).toEqual([false, true])
    expect(ruleScripts()).toHaveLength(1)
    two.dispose()
    expect(isMarked(second)).toBe(false)
    expect(ruleScripts()).toHaveLength(0)
  })

  it('uses the one the host put in its HTML and leaves it there', async () => {
    supportRules()
    const own = document.createElement('script')
    own.type = 'speculationrules'
    own.textContent = SPECULATION_RULES
    document.head.append(own)
    const page = documentPreload(), target = link('/a')
    await run(page.task(target))
    expect(isMarked(target)).toBe(true)
    expect(ruleScripts()).toEqual([own])
    page.dispose()
    expect(ruleScripts()).toEqual([own])
  })

  it('is not confused with other rules, and comes back when something removed it', async () => {
    supportRules()
    const other = document.createElement('script')
    other.type = 'speculationrules'
    other.textContent = '{"prefetch":[]}'
    document.head.append(other)
    const page = documentPreload()
    await run(page.task(link('/a')))
    expect(ruleScripts()).toHaveLength(2)
    document.head.replaceChildren()
    await run(page.task(link('/b')))
    expect(ruleScripts().map((script) => script.textContent)).toEqual([SPECULATION_RULES])
  })

  it('gives way to prefetch when the page refuses the script text', async () => {
    supportRules()
    // What Trusted Types do under require-trusted-types-for 'script'.
    vi.spyOn(HTMLScriptElement.prototype, 'textContent', 'set').mockImplementation(() => { throw new TypeError('TrustedScript required') })
    const prefetch = vi.fn(), target = link('/a')
    expect(await run(documentPreload({ prefetch }).task(target))).toEqual({ status: 'ready' })
    expect(prefetch).toHaveBeenCalledOnce()
    expect(isMarked(target)).toBe(false)
    expect(ruleScripts()).toHaveLength(0)
  })
})

describe('marked links', () => {
  it('marks a new link to a page that another link already prepared', async () => {
    supportRules()
    const page = documentPreload(), first = link('/a')
    await run(page.task(first))
    first.remove()
    const second = link('/a')
    await run(page.task(second))
    expect(isMarked(second)).toBe(true)
  })

  it('keeps the last 50 marked', async () => {
    supportRules()
    const page = documentPreload(), scheduler = preloader()
    const links = Array.from({ length: 51 }, (_, index) => link(`/page/${index}`))
    for (const element of links.slice(0, 50)) await run(page.task(element), scheduler)
    await run(page.task(links[0]!), scheduler)
    expect(links.filter(isMarked)).toHaveLength(50)
    await run(page.task(links[50]!), scheduler)
    expect(links.filter((element) => !isMarked(element))).toEqual([links[1]])
  })

  it.each([
    ['href', '/sign-out'], ['href', 'https://other.example/'], ['target', '_blank'], ['download', ''],
  ])('drops the mark when %s becomes %j, so the browser does not fetch what nobody asked for', async (name, value) => {
    supportRules()
    const page = documentPreload(), changed = link('/a'), untouched = link('/b')
    await run(page.task(changed)); await run(page.task(untouched))
    changed.setAttribute(name, value)
    await tick()
    expect([changed, untouched].map(isMarked)).toEqual([false, true])
  })

  it('keeps the mark when the same address is written again, and marks a changed link on the next run', async () => {
    supportRules()
    const page = documentPreload(), element = link('/a'), task = page.task(element)
    await run(task)
    element.setAttribute('href', '/a#part'); await tick()
    expect(isMarked(element)).toBe(true)
    element.setAttribute('href', '/b'); await tick()
    expect(isMarked(element)).toBe(false)
    await run(task)
    expect(isMarked(element)).toBe(true)
  })
})

describe('without speculation rules', () => {
  it.each<[string, () => void]>([
    ['is missing', () => undefined],
    ['says no', () => supportRules(() => false)],
    ['throws', () => supportRules(() => { throw new Error('denied') })],
  ])('calls prefetch with the address, its fragment removed, and the signal when supports() %s', async (_, setUp) => {
    setUp()
    const prefetch = vi.fn((_href: string, _signal: AbortSignal) => undefined), target = link('/a?x=1#part')
    expect(await run(documentPreload({ prefetch }).task(target))).toEqual({ status: 'ready' })
    expect(prefetch.mock.calls).toEqual([[`${ORIGIN}/a?x=1`, expect.any(AbortSignal)]])
    expect(isMarked(target)).toBe(false)
    expect(ruleScripts()).toHaveLength(0)
  })

  it('does nothing for the document without prefetch, and still loads the image', async () => {
    const target = link('/a'), done = run(documentPreload().task(target, '/hero.jpg'))
    await tick()
    lastImage().dispatchEvent(new Event('load'))
    expect(await done).toEqual({ status: 'ready' })
    expect(isMarked(target)).toBe(false)
    expect(ruleScripts()).toHaveLength(0)
  })

  it('asks once for a page that is ready, whichever link leads to it', async () => {
    const prefetch = vi.fn(async () => undefined), page = documentPreload({ prefetch }), task = page.task(link('/a'))
    await run(task); await run(task)
    await run(page.task(link('/a#part')))
    expect(prefetch).toHaveBeenCalledTimes(1)
    await run(page.task(link('/a?page=2')))
    expect(prefetch).toHaveBeenCalledTimes(2)
  })

  it('asks once for a page that two links ask for at the same time', async () => {
    const prefetch = vi.fn(() => new Promise(() => undefined)), page = documentPreload({ prefetch }), scheduler = preloader()
    void run(page.task(link('/a')), scheduler)
    expect(await run(page.task(link('/a')), scheduler)).toEqual({ status: 'ready' })
    expect(prefetch).toHaveBeenCalledTimes(1)
  })

  it.each<[string, () => unknown]>([
    ['throws', () => { throw new Error('offline') }],
    ['rejects', () => Promise.reject(new Error('offline'))],
  ])('reports a prefetch that %s and asks again on the next run', async (_, fail) => {
    const prefetch = vi.fn<() => unknown>().mockImplementationOnce(fail), task = documentPreload({ prefetch }).task(link('/a'))
    expect(await run(task)).toMatchObject({ status: 'failed', error: { code: 'task-failed', cause: { message: 'offline' } } })
    expect(await run(task)).toEqual({ status: 'ready' })
    expect(prefetch).toHaveBeenCalledTimes(2)
  })

  it('asks again after a cancel, also while a prefetch that ignores its signal is still open', async () => {
    let settleFirst!: () => void
    const prefetch = vi.fn<(href: string, signal: AbortSignal) => unknown>()
      .mockImplementationOnce(() => new Promise<void>((_, reject) => { settleFirst = () => reject(new Error('late')) }))
    const scheduler = preloader(), task = documentPreload({ prefetch }).task(link('/a'))
    const first = run(task, scheduler)
    await tick()
    scheduler.clear()
    expect(await first).toEqual({ status: 'canceled' })
    expect(prefetch.mock.calls[0]![1].aborted).toBe(true)
    expect(await run(task, scheduler)).toEqual({ status: 'ready' })
    expect(prefetch).toHaveBeenCalledTimes(2)
    settleFirst()
    await tick()
    await run(task, scheduler)
    expect(prefetch).toHaveBeenCalledTimes(2)
  })

  it('remembers a bounded number of pages', async () => {
    const prefetch = vi.fn(), page = documentPreload({ prefetch }), scheduler = preloader()
    const element = link('/page/0'), task = page.task(element)
    for (let index = 0; index <= 256; index++) { element.setAttribute('href', `/page/${index}`); await run(task, scheduler) }
    expect(prefetch).toHaveBeenCalledTimes(257)
    await run(task, scheduler)
    expect(prefetch).toHaveBeenCalledTimes(257)
    element.setAttribute('href', '/page/0'); await run(task, scheduler)
    expect(prefetch).toHaveBeenCalledTimes(258)
  })
})

describe('links it leaves alone', () => {
  const cases: Array<[string, string | null, Record<string, string>?]> = [
    ['another origin', 'https://other.example/a'],
    ['another port', 'http://localhost:9999/a'],
    ['mailto', 'mailto:someone@example.com'],
    ['javascript', 'javascript:void(0)'],
    ['a blob of this origin', `blob:${ORIGIN}/0b0c`],
    ['this page', '/current?tab=1'],
    ['a part of this page', '#part'],
    ['an empty address', ''],
    ['no address', null],
    ['an address that does not parse', 'http://['],
    ['a named download', '/a.pdf', { download: 'a.pdf' }],
    ['a bare download', '/a.pdf', { download: '' }],
    ['a new tab', '/a', { target: '_blank' }],
    ['a named frame', '/a', { target: 'preview' }],
  ]
  it.each(cases)('%s', async (_, href, attributes) => {
    const prefetch = vi.fn(), element = link(href, attributes), task = documentPreload({ prefetch }).task(element, '/hero.jpg')
    expect(await run(task)).toEqual({ status: 'ready' })
    supportRules()
    expect(await run(task)).toEqual({ status: 'ready' })
    expect(prefetch).not.toHaveBeenCalled()
    expect(images).toHaveLength(0)
    expect(isMarked(element)).toBe(false)
  })

  it('follows the target of <base> unless the link has its own', async () => {
    const base = document.createElement('base')
    base.target = '_blank'
    document.head.append(base)
    const prefetch = vi.fn(), page = documentPreload({ prefetch })
    await run(page.task(link('/a')))
    expect(prefetch).not.toHaveBeenCalled()
    await run(page.task(link('/b', { target: '_SELF' }))); await run(page.task(link('/c', { target: '' })))
    expect(prefetch).toHaveBeenCalledTimes(2)
  })

  it('takes this path with another query as another page', async () => {
    const prefetch = vi.fn()
    await run(documentPreload({ prefetch }).task(link('/current?tab=2')))
    expect(prefetch).toHaveBeenCalledOnce()
  })

  it('reads the address when the task runs', async () => {
    const prefetch = vi.fn(), element = link('/old'), task = documentPreload({ prefetch }).task(element)
    element.setAttribute('href', '/new')
    await run(task)
    expect(prefetch).toHaveBeenCalledWith(`${ORIGIN}/new`, expect.any(AbortSignal))
    element.setAttribute('href', 'https://other.example/')
    await run(task)
    expect(prefetch).toHaveBeenCalledOnce()
  })
})

describe('the main image', () => {
  const hero: PreloadImage = { src: '/hero.jpg', srcset: '/hero-640.jpg 640w, /hero.jpg 1600w', sizes: '100vw', crossOrigin: 'anonymous' }

  it('is requested as the page will request it, with every attribute set before src', async () => {
    const done = run(documentPreload().task(link('/a'), hero))
    await tick()
    expect(images).toHaveLength(1)
    expect(lastImage().getAttribute('src')).toBe('/hero.jpg')
    expect(images[0]!.atSrc).toEqual({ srcset: hero.srcset, sizes: '100vw', crossorigin: 'anonymous' })
    lastImage().dispatchEvent(new Event('load'))
    expect(await done).toEqual({ status: 'ready' })
  })

  it('may be a plain address, which sets nothing else', async () => {
    void run(documentPreload().task(link('/a'), '/hero.jpg'))
    await tick()
    expect(images[0]!.atSrc).toEqual({ srcset: null, sizes: null, crossorigin: null })
  })

  it('may be chosen from the link when the task runs', async () => {
    const element = link('/a'), choose = vi.fn((from: HTMLAnchorElement) => from.dataset.hero)
    const task = documentPreload().task(element, choose)
    expect(choose).not.toHaveBeenCalled()
    element.dataset.hero = '/chosen.jpg'
    void run(task)
    await tick()
    expect(choose.mock.calls).toEqual([[element]])
    expect(lastImage().getAttribute('src')).toBe('/chosen.jpg')
  })

  it.each([undefined, null, ''])('is skipped when the host has none (%j)', async (none) => {
    const page = documentPreload()
    expect(await run(page.task(link('/a'), none))).toEqual({ status: 'ready' })
    expect(await run(page.task(link('/a'), () => none))).toEqual({ status: 'ready' })
    expect(images).toHaveLength(0)
  })

  it('is loaded once when ready, also for another link, and again when it differs in more than src', async () => {
    const page = documentPreload(), task = page.task(link('/a'), hero), done = run(task)
    await tick(); lastImage().dispatchEvent(new Event('load')); await done
    await run(task); await run(page.task(link('/b'), { ...hero }))
    expect(images).toHaveLength(1)
    void run(page.task(link('/a'), { ...hero, sizes: '50vw' }))
    await tick()
    expect(images).toHaveLength(2)
  })

  it('drops the request and its handlers on a cancel, and may be asked for again', async () => {
    const scheduler = preloader(), task = documentPreload().task(link('/a'), hero), done = run(task, scheduler)
    await tick()
    const { element } = images[0]!
    expect(element.onload).not.toBeNull()
    scheduler.clear()
    expect(await done).toEqual({ status: 'canceled' })
    expect([element.hasAttribute('src'), element.hasAttribute('srcset')]).toEqual([false, false])
    expect([element.onload, element.onerror]).toEqual([null, null])
    const again = run(task, scheduler)
    await tick()
    expect(images).toHaveLength(2)
    lastImage().dispatchEvent(new Event('load'))
    expect(await again).toEqual({ status: 'ready' })
  })

  it('leaves no handler or abort listener behind once it settled', async () => {
    const controller = new AbortController(), remove = vi.spyOn(controller.signal, 'removeEventListener')
    const done = createImagePreloadTask(hero).run(controller.signal)
    const element = lastImage()
    element.dispatchEvent(new Event('load'))
    await done
    expect([element.onload, element.onerror]).toEqual([null, null])
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    controller.abort()
    expect(element.getAttribute('src')).toBe('/hero.jpg')
  })

  it('reports a failed image, keeps the document, and asks for the image alone on the next run', async () => {
    const prefetch = vi.fn(), task = documentPreload({ prefetch }).task(link('/a'), hero), done = run(task)
    await tick(); lastImage().dispatchEvent(new Event('error'))
    expect(await done).toMatchObject({ status: 'failed', error: { cause: { name: 'PreloadError', code: 'task-failed' } } })
    const again = run(task)
    await tick(); lastImage().dispatchEvent(new Event('load'))
    expect(await again).toEqual({ status: 'ready' })
    expect([images.length, prefetch.mock.calls.length]).toEqual([2, 1])
  })

  it('is loaded when the document fails, and the document alone is asked for on the next run', async () => {
    const prefetch = vi.fn<() => unknown>().mockRejectedValueOnce(new Error('offline'))
    const task = documentPreload({ prefetch }).task(link('/a'), hero), done = run(task)
    await tick(); lastImage().dispatchEvent(new Event('load'))
    expect(await done).toMatchObject({ status: 'failed', error: { cause: { message: 'offline' } } })
    expect(await run(task)).toEqual({ status: 'ready' })
    expect([images.length, prefetch.mock.calls.length]).toEqual([1, 2])
  })

  it('does not stop the document when choosing it throws', async () => {
    supportRules()
    const element = link('/a')
    const done = await run(documentPreload().task(element, () => { throw new Error('no image') }))
    expect(done).toMatchObject({ status: 'failed', error: { cause: { message: 'no image' } } })
    expect(isMarked(element)).toBe(true)
  })
})

describe('createImagePreloadTask', () => {
  it('loads an image of this page once, and again only after a failure or a cancel', async () => {
    const task = createImagePreloadTask('/next.jpg'), scheduler = preloader()
    const failed = run(task, scheduler)
    await tick(); lastImage().dispatchEvent(new Event('error'))
    expect(await failed).toMatchObject({ status: 'failed' })
    void run(task, scheduler)
    await tick(); scheduler.clear()
    const loaded = run(task, scheduler)
    await tick(); lastImage().dispatchEvent(new Event('load'))
    expect(await loaded).toEqual({ status: 'ready' })
    expect(images).toHaveLength(3)
    expect(await run(task, scheduler)).toEqual({ status: 'ready' })
    expect(images).toHaveLength(3)
  })
})

describe('under the scheduler', () => {
  it('gives every task its own key, whatever the length of the address', async () => {
    vi.useFakeTimers()
    const prefetch = vi.fn(), page = documentPreload({ prefetch }), long = `/a?q=${'x'.repeat(2000)}`
    const element = link(long), unbind = bindPreloadIntent(element, preloader(), page.task(element))
    element.dispatchEvent(new Event('pointerenter'))
    await vi.advanceTimersByTimeAsync(75)
    expect(prefetch).toHaveBeenCalledWith(ORIGIN + long, expect.any(AbortSignal))
    unbind()
    const keys = [page.task(element), page.task(element), createImagePreloadTask('/a.jpg'), createImagePreloadTask('/a.jpg')].map(({ key }) => key)
    expect(new Set(keys).size).toBe(4)
  })

  it('does nothing when a wrapping task passes a signal that was already aborted', async () => {
    const prefetch = vi.fn(), signal = AbortSignal.abort()
    await documentPreload({ prefetch }).task(link('/a'), '/hero.jpg').run(signal)
    await createImagePreloadTask('/hero.jpg').run(signal)
    expect([prefetch.mock.calls.length, images.length]).toEqual([0, 0])
  })

  it('prepares nothing while the policy holds it back', async () => {
    supportRules()
    const scheduler = preloader(), element = link('/a')
    scheduler.setAllowed(false)
    const done = run(documentPreload().task(element, '/hero.jpg'), scheduler)
    await tick()
    expect([isMarked(element), ruleScripts().length, images.length]).toEqual([false, 0, 0])
    scheduler.setAllowed(true)
    await tick()
    expect([isMarked(element), ruleScripts().length, images.length]).toEqual([true, 1, 1])
    lastImage().dispatchEvent(new Event('load'))
    expect(await done).toEqual({ status: 'ready' })
  })

  it('keeps the document when the image runs into the deadline, and asks for the image again', async () => {
    vi.useFakeTimers()
    supportRules()
    const scheduler = preloader({ timeoutMs: 1000 }), element = link('/a')
    const task = documentPreload().task(element, '/hero.jpg'), done = run(task, scheduler)
    await vi.advanceTimersByTimeAsync(1000)
    expect(await done).toMatchObject({ status: 'failed', error: { code: 'timeout' } })
    expect(lastImage().hasAttribute('src')).toBe(false)
    expect(isMarked(element)).toBe(true)
    void run(task, scheduler)
    await tick()
    expect(images).toHaveLength(2)
  })
})

describe('dispose', () => {
  it('is final: its marks and its rule are gone, and its tasks do nothing', async () => {
    supportRules()
    const prefetch = vi.fn(), page = documentPreload({ prefetch }), element = link('/a'), task = page.task(element, '/hero.jpg')
    const before = document.documentElement.outerHTML, disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect')
    void run(task)
    await tick()
    expect(document.documentElement.outerHTML).not.toBe(before)
    page.dispose(); page.dispose()
    expect(disconnect).toHaveBeenCalled()
    expect(document.documentElement.outerHTML).toBe(before)
    expect(await run(task)).toEqual({ status: 'ready' })
    expect(document.documentElement.outerHTML).toBe(before)
    expect([images.length, prefetch.mock.calls.length]).toEqual([1, 0])
  })

  it('of an instance that added nothing leaves the rule of another one', async () => {
    supportRules()
    await run(documentPreload().task(link('/a')))
    documentPreload().dispose()
    expect(ruleScripts()).toHaveLength(1)
  })
})

describe('invalid input', () => {
  const invalid = (code: string) => expect.objectContaining({ name: 'PreloadError', code })
  it('is refused when the factory or a task is made', () => {
    expect(() => createDocumentPreload({ prefetch: 'yes' as never })).toThrowError(invalid('invalid-options'))
    expect(() => createDocumentPreload({ nonce: 1 as never })).toThrowError(invalid('invalid-options'))
    const page = documentPreload({ prefetch: undefined, nonce: undefined })
    expect(() => page.task(undefined as never)).toThrowError(invalid('invalid-task'))
    expect(() => page.task(link('/a'), 5 as never)).toThrowError(invalid('invalid-task'))
    expect(() => page.task(link('/a'), { srcset: '/a.jpg 1x' } as never)).toThrowError(invalid('invalid-task'))
    expect(() => createImagePreloadTask('')).toThrowError(invalid('invalid-task'))
    expect(() => createImagePreloadTask({ src: '' })).toThrowError(invalid('invalid-task'))
  })

  it('fails the task when it comes from the image function', async () => {
    const task = documentPreload().task(link('/a'), () => ({ src: 7 }) as never)
    expect(await run(task)).toMatchObject({ status: 'failed', error: { cause: { code: 'invalid-task' } } })
  })
})
