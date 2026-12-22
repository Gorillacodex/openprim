/**
 * Preload tasks for the next page of a site made of server-rendered documents: the document behind a link and its main image.
 * The scheduler in ../preload decides when they run. Importing this module reads no browser global, and without a `document`
 * its tasks do nothing.
 */
import { PreloadError, type PreloadTask } from '../preload'

/** Marks a link whose page the browser should prefetch. */
export const PREFETCH_ATTRIBUTE = 'data-openprim-prefetch'
/**
 * The text of the one speculation rules script. A Content-Security-Policy allows an inline script by the hash of its exact
 * text, so changing a character here breaks the policy of every host that uses the hash.
 */
export const SPECULATION_RULES =
  '{"prefetch":[{"source":"document","where":{"selector_matches":"a[data-openprim-prefetch]"},"eagerness":"immediate"}]}'

/** Chrome's limit for prefetches of eagerness "immediate". Past it the oldest mark goes, which makes room for the newest. */
const MAX_MARKED = 50
/** How many prefetched pages and loaded images an instance remembers. A forgotten one is prepared again when asked for. */
const MAX_REMEMBERED = 256

/** An image as the page that shows it requests it. Another srcset, sizes or crossOrigin there can mean another file. */
export interface PreloadImage {
  src: string
  srcset?: string | undefined
  sizes?: string | undefined
  crossOrigin?: 'anonymous' | 'use-credentials' | undefined
}
/** A plain string is the image's address. Nothing, or an empty string, means that there is no image to load. */
export type PreloadImageSource = string | PreloadImage | null | undefined

export interface DocumentPreloadOptions {
  /** Gets a page ready where the browser has no speculation rules. The address is absolute and has no fragment. */
  prefetch?: ((href: string, signal: AbortSignal) => unknown) | undefined
  /** The nonce for the speculation rules script, for a Content-Security-Policy without its hash. */
  nonce?: string | undefined
}
export interface DocumentPreload {
  /**
   * Prepares the page behind `link` and that page's main image. The link, and an image given as a function, are read when the
   * task runs. A link that does not open another page of this site in this tab is skipped without an error.
   */
  task(link: HTMLAnchorElement, image?: PreloadImageSource | ((link: HTMLAnchorElement) => PreloadImageSource)): PreloadTask
  /** Final: removes the marks and, with the last instance, the rule. The browser then drops prefetches it has not used. */
  dispose(): void
}

let lastTask = 0
/** Not the address: the scheduler keeps the key while the address may change, and it refuses a key over 512 characters. */
const taskKey = (kind: string) => `openprim-${kind}:${++lastTask}`

/** The rule this module added to the page. Every instance uses it, and it leaves with the last of them. */
let ruleScript: HTMLScriptElement | undefined
const ruleUsers = new Set<object>()

function speculationRulesSupported(): boolean {
  try { return HTMLScriptElement.supports('speculationrules') } catch { return false }
}

/** Says whether the rule is in the page. It may have been there already, in the host's HTML. */
function installRule(user: object, nonce: string | undefined): boolean {
  try {
    ruleUsers.add(user)
    const scripts = document.querySelectorAll('script[type="speculationrules"]')
    if ([...scripts].some((script) => script.textContent === SPECULATION_RULES)) return true
    const script = document.createElement('script')
    script.type = 'speculationrules'
    if (nonce !== undefined) script.nonce = nonce
    script.textContent = SPECULATION_RULES
    document.head.append(script)
    ruleScript = script
    return true
  } catch { return false /* Trusted Types can refuse the text. */ }
}

function releaseRule(user: object): void {
  ruleUsers.delete(user)
  if (ruleUsers.size > 0) return
  ruleScript?.remove()
  ruleScript = undefined
}

/** The page a link opens in this tab, without the fragment, or undefined when there is nothing to prepare. */
function pageBehind(link: HTMLAnchorElement): string | undefined {
  let url: URL
  try { url = new URL(link.href) } catch { return undefined }
  // The protocol too: a blob: address has the origin of the page that made it.
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== location.origin) return undefined
  if (url.pathname === location.pathname && url.search === location.search) return undefined
  const target = link.getAttribute('target') ?? document.querySelector('base[target]')?.getAttribute('target') ?? ''
  if (link.hasAttribute('download') || !['', '_self'].includes(target.toLowerCase())) return undefined
  url.hash = ''
  return url.href
}

function parseImage(source: PreloadImageSource): PreloadImage | undefined {
  if (source === undefined || source === null || source === '') return undefined
  const image = typeof source === 'string' ? { src: source } : source
  if (typeof image.src !== 'string' || !image.src) throw new PreloadError('invalid-task', 'An image needs a nonempty src')
  return image
}

function loadImage(source: PreloadImage, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    const settle = () => {
      image.onload = image.onerror = null
      signal.removeEventListener('abort', stop)
    }
    const stop = () => {
      settle()
      image.removeAttribute('srcset')
      image.removeAttribute('src')
      reject(signal.reason)
    }
    image.onload = () => { settle(); resolve() }
    image.onerror = () => { settle(); reject(new PreloadError('task-failed', 'The image did not load')) }
    signal.addEventListener('abort', stop, { once: true })
    // src comes last: setting it starts the request, which the other three decide.
    if (source.crossOrigin !== undefined) image.crossOrigin = source.crossOrigin
    if (source.sizes !== undefined) image.sizes = source.sizes
    if (source.srcset !== undefined) image.srcset = source.srcset
    image.src = source.src
  })
}

/** What is ready or on its way, by name, the oldest first. The signal tells which run an entry belongs to. */
type Memory = Map<string, AbortSignal>

/** Does the work unless it is done or on its way. After a failure or a cancel it may be asked for again. */
async function once(memory: Memory, name: string, signal: AbortSignal, work: () => unknown): Promise<void> {
  if (memory.has(name)) return
  const forget = () => { if (memory.get(name) === signal) memory.delete(name) }
  memory.set(name, signal)
  for (const oldest of memory.keys()) {
    if (memory.size <= MAX_REMEMBERED) break
    memory.delete(oldest)
  }
  signal.addEventListener('abort', forget, { once: true })
  try {
    await work()
  } catch (error) {
    forget()
    throw error
  } finally {
    signal.removeEventListener('abort', forget)
  }
}

const loadImageOnce = (memory: Memory, image: PreloadImage, signal: AbortSignal) =>
  once(memory, JSON.stringify(['image', image.src, image.srcset, image.sizes, image.crossOrigin]), signal, () => loadImage(image, signal))

/** Prepares an image of the current page, such as the next one of a gallery. Once it is loaded, the task does nothing. */
export function createImagePreloadTask(image: string | PreloadImage): PreloadTask {
  const parsed = parseImage(image)
  if (!parsed) throw new PreloadError('invalid-task', 'An image needs a nonempty src')
  const memory: Memory = new Map()
  return {
    key: taskKey('image'),
    async run(signal) {
      if (!signal.aborted && typeof document !== 'undefined') await loadImageOnce(memory, parsed, signal)
    },
  }
}

/**
 * Makes tasks for the links the host registers. It never looks for links itself: following one can have an effect, such as
 * signing out, and only the host knows which are safe.
 */
export function createDocumentPreload(options: DocumentPreloadOptions = {}): DocumentPreload {
  const { prefetch, nonce } = options
  if (prefetch !== undefined && typeof prefetch !== 'function') throw new PreloadError('invalid-options', 'prefetch must be a function')
  if (nonce !== undefined && typeof nonce !== 'string') throw new PreloadError('invalid-options', 'nonce must be a string')
  const memory: Memory = new Map()
  /** The marked links and the page each was marked for, the oldest first. */
  const marked = new Map<HTMLAnchorElement, string>()
  const ruleUser = {}
  let changes: MutationObserver | undefined
  let disposed = false

  const unmark = (link: HTMLAnchorElement) => {
    marked.delete(link)
    link.removeAttribute(PREFETCH_ATTRIBUTE)
  }
  const mark = (link: HTMLAnchorElement, page: string) => {
    marked.delete(link)
    marked.set(link, page)
    link.setAttribute(PREFETCH_ATTRIBUTE, '')
    for (const oldest of marked.keys()) {
      if (marked.size <= MAX_MARKED) break
      unmark(oldest)
    }
    // The browser would prefetch a marked link's new address by itself, and pages reuse link elements for other addresses.
    changes ??= new MutationObserver(() => {
      for (const [changed, before] of marked) if (pageBehind(changed) !== before) unmark(changed)
    })
    changes.observe(link, { attributeFilter: ['href', 'target', 'download'] })
  }
  const prepareDocument = async (link: HTMLAnchorElement, page: string, signal: AbortSignal) => {
    // Not remembered: the prefetch lives as long as a marked link in the page leads to it, and marking again costs nothing.
    if (speculationRulesSupported() && installRule(ruleUser, nonce)) mark(link, page)
    else if (prefetch) await once(memory, page, signal, () => prefetch(page, signal))
  }

  return {
    task(link, image) {
      if (!link || typeof link !== 'object') throw new PreloadError('invalid-task', 'A task needs a link')
      const chosen = typeof image === 'function' ? undefined : parseImage(image)
      const prepareImage = async (signal: AbortSignal) => {
        const source = typeof image === 'function' ? parseImage(image(link)) : chosen
        if (source) await loadImageOnce(memory, source, signal)
      }
      return {
        key: taskKey('document'),
        async run(signal) {
          if (disposed || signal.aborted || typeof document === 'undefined') return
          const page = pageBehind(link)
          if (page === undefined) return
          // Side by side, and one failing leaves the other to finish.
          const parts = await Promise.allSettled([prepareDocument(link, page, signal), prepareImage(signal)])
          for (const part of parts) if (part.status === 'rejected') throw part.reason
        },
      }
    },
    dispose() {
      disposed = true
      changes?.disconnect()
      for (const link of [...marked.keys()]) unmark(link)
      releaseRule(ruleUser)
    },
  }
}
