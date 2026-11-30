import { PreloadError, type PreloadHandle, type Preloader, type PreloadTask } from '../preload'

export interface PreloadIntentOptions { hoverDelayMs?: number }
export interface PreloadIntentHandlers {
  onPointerEnter(): void
  onPointerLeave(): void
  onFocus(): void
  onTouchStart(): void
  dispose(): void
}
function delay(value: number, max: number, label: string): number {
  if (!Number.isInteger(value) || value < 0 || value > max) throw new PreloadError('invalid-options', `${label} must be an integer from 0 to ${max}`)
  return value
}
/** Owns only this link's queued interest. Leaving never cancels another user's running read. */
export function createPreloadIntent(preloader: Preloader, task: PreloadTask, options: PreloadIntentOptions = {}): PreloadIntentHandlers {
  const hoverDelayMs = delay(options.hoverDelayMs ?? 75, 1000, 'hoverDelayMs')
  let timer: ReturnType<typeof setTimeout> | undefined
  let handle: PreloadHandle | undefined
  const stopTimer = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined }
  const prepare = () => {
    stopTimer()
    if (handle) return
    handle = preloader.schedule(task, 'intent')
    const current = handle
    void current.done.then(() => { if (handle === current) handle = undefined })
  }
  const dispose = () => { stopTimer(); handle?.cancel(); handle = undefined }
  return {
    onPointerEnter() { if (timer === undefined && !handle) timer = setTimeout(prepare, hoverDelayMs) },
    onPointerLeave: dispose,
    onFocus: prepare,
    onTouchStart: prepare,
    dispose,
  }
}

/** Native DOM adapter. The host supplies explicitly registered safe tasks, never a crawler. */
export function bindPreloadIntent(element: EventTarget, preloader: Preloader, task: PreloadTask, options?: PreloadIntentOptions): () => void {
  const handlers = createPreloadIntent(preloader, task, options)
  const bindings: Array<[string, () => void]> = [
    ['pointerenter', handlers.onPointerEnter], ['pointerleave', handlers.onPointerLeave],
    ['focus', handlers.onFocus], ['touchstart', handlers.onTouchStart],
  ]
  for (const [name, callback] of bindings) element.addEventListener(name, callback, { passive: true })
  return () => { for (const [name, callback] of bindings) element.removeEventListener(name, callback); handlers.dispose() }
}

type Connection = EventTarget & { saveData?: boolean; effectiveType?: string }
/** Optional browser environment policy. Importing this module never reads browser globals. */
export function installPreloadPolicy(preloader: Preloader): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => undefined
  const cleanups: Array<() => void> = []
  let connection: Connection | undefined
  try { connection = (navigator as Navigator & { connection?: Connection }).connection } catch { /* An absent network hint is not an error. */ }
  const update = () => {
    let allowed = true
    try { if (document.visibilityState === 'hidden') allowed = false } catch { /* Unknown visibility leaves ordinary behavior. */ }
    try { if (navigator.onLine === false) allowed = false } catch { /* Network availability is only a hint. */ }
    try { if (connection?.saveData || ['slow-2g', '2g'].includes(connection?.effectiveType ?? '')) allowed = false } catch { /* Optional API may be denied. */ }
    preloader.setAllowed(allowed)
  }
  const listen = (target: EventTarget | undefined, event: string) => {
    try {
      target?.addEventListener(event, update)
      cleanups.push(() => target?.removeEventListener(event, update))
    } catch { /* Restricted browser integrations must not crash the app. */ }
  }
  listen(document, 'visibilitychange'); listen(window, 'online'); listen(window, 'offline'); listen(connection, 'change')
  update()
  return () => {
    for (const cleanup of cleanups) { try { cleanup() } catch { /* Best-effort cleanup of optional APIs. */ } }
    preloader.setAllowed(false)
  }
}

export interface WarmPreloadOptions { delayMs?: number }
/** Called after the host's real initial-ready milestone, not automatically at document.load. */
export function warmPreloads(preloader: Preloader, tasks: readonly PreloadTask[], options: WarmPreloadOptions = {}): () => void {
  const delayMs = delay(options.delayMs ?? 150, 60_000, 'delayMs')
  let disposed = false, idle: number | undefined
  let fallback: ReturnType<typeof setTimeout> | undefined
  const handles: PreloadHandle[] = []
  const submit = () => {
    if (disposed) return
    for (const task of tasks) handles.push(preloader.schedule(task, 'background'))
  }
  const timer = setTimeout(() => {
    try {
      if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
        idle = window.requestIdleCallback(submit, { timeout: 1000 })
        return
      }
    } catch { /* A denied idle API falls back to a cancellable timer. */ }
    fallback = setTimeout(submit, 0)
  }, delayMs)
  return () => {
    disposed = true; clearTimeout(timer)
    if (fallback !== undefined) clearTimeout(fallback)
    if (idle !== undefined) { try { window.cancelIdleCallback(idle) } catch { /* Callback also checks disposed. */ } }
    for (const handle of handles) handle.cancel()
  }
}
