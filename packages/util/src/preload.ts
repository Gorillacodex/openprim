/** Bounded preparation lifecycle. Results and their freshness belong to the caller's cache. */
export type PreloadPriority = 'background' | 'intent' | 'navigation'
export type PreloadErrorCode = 'invalid-options' | 'invalid-task' | 'task-failed' | 'timeout'
export class PreloadError extends Error {
  override readonly name = 'PreloadError'
  constructor(readonly code: PreloadErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options)
  }
}
export function isPreloadError(value: unknown): value is PreloadError {
  if (!value || typeof value !== 'object') return false
  const error = value as Partial<PreloadError>
  return error.name === 'PreloadError' && typeof error.message === 'string' &&
    ['invalid-options', 'invalid-task', 'task-failed', 'timeout'].includes(error.code ?? '')
}
export interface PreloadTask { key: string; run(signal: AbortSignal): unknown | PromiseLike<unknown> }
export type PreloadOutcome =
  | { status: 'ready' }
  | { status: 'failed'; error: PreloadError }
  | { status: 'canceled' }
  | { status: 'skipped'; reason: 'queue-full' | 'disposed' }
export interface PreloadHandle { done: Promise<PreloadOutcome>; cancel(): void }
export interface PreloadEvent { key: string; priority: PreloadPriority; status: 'queued' | 'running' | PreloadOutcome['status'] }
export interface PreloaderOptions {
  concurrency?: number
  maxQueued?: number
  timeoutMs?: number
  ready?: boolean
  onEvent?(event: PreloadEvent): void
}
export interface Preloader {
  schedule(task: PreloadTask, priority?: PreloadPriority): PreloadHandle
  setReady(ready: boolean): void
  setAllowed(allowed: boolean): void
  clear(): void
  dispose(): void
  stats(): { queued: number; running: number; disposed: boolean }
}
interface Interest { settle(result: PreloadOutcome): void }
interface Job {
  task: PreloadTask
  priority: PreloadPriority
  order: number
  state: 'queued' | 'running' | 'done'
  signal: AbortController
  interests: Set<Interest>
  timer?: ReturnType<typeof setTimeout>
}
const rank: Record<PreloadPriority, number> = { background: 0, intent: 1, navigation: 2 }
function integer(value: number, min: number, max: number, field: string): number {
  if (!Number.isInteger(value) || value < min || value > max) throw new PreloadError('invalid-options', `${field} must be an integer from ${min} to ${max}`)
  return value
}

export function createPreloader(options: PreloaderOptions = {}): Preloader {
  const concurrency = integer(options.concurrency ?? 2, 1, 16, 'concurrency')
  const maxQueued = integer(options.maxQueued ?? 32, 1, 1024, 'maxQueued')
  const timeoutMs = integer(options.timeoutMs ?? 15_000, 1, 120_000, 'timeoutMs')
  if (options.ready !== undefined && typeof options.ready !== 'boolean') throw new PreloadError('invalid-options', 'ready must be boolean')
  if (options.onEvent !== undefined && typeof options.onEvent !== 'function') throw new PreloadError('invalid-options', 'onEvent must be a function')
  const jobs = new Map<string, Job>()
  let ready = options.ready ?? false, allowed = true, disposed = false, order = 0, clearing = false
  const emit = (job: Job, status: PreloadEvent['status']) => {
    try { options.onEvent?.({ key: job.task.key, priority: job.priority, status }) } catch { /* Telemetry cannot break navigation. */ }
  }
  const stats = () => ({
    queued: [...jobs.values()].filter((job) => job.state === 'queued').length,
    running: [...jobs.values()].filter((job) => job.state === 'running').length,
    disposed,
  })
  function finish(job: Job, result: PreloadOutcome, abort = false) {
    if (job.state === 'done') return
    job.state = 'done'
    if (job.timer !== undefined) clearTimeout(job.timer)
    if (jobs.get(job.task.key) === job) jobs.delete(job.task.key)
    if (abort) job.signal.abort()
    for (const interest of job.interests) interest.settle(result)
    job.interests.clear()
    emit(job, result.status)
    pump()
  }
  function start(job: Job) {
    job.state = 'running'
    job.timer = setTimeout(() => finish(job, { status: 'failed', error: new PreloadError('timeout', 'Preload task exceeded its deadline') }, true), timeoutMs)
    emit(job, 'running')
    void Promise.resolve().then(() => {
      if (job.state !== 'done' && !job.signal.signal.aborted) return job.task.run(job.signal.signal)
    }).then(
      () => finish(job, { status: 'ready' }),
      (cause: unknown) => finish(job, { status: 'failed', error: new PreloadError('task-failed', 'Preload task failed', { cause }) }),
    )
  }
  function pump() {
    if (disposed || clearing) return
    const queued = [...jobs.values()].filter((job) => job.state === 'queued')
      .sort((a, b) => rank[b.priority] - rank[a.priority] || a.order - b.order)
    for (const job of queued) {
      if (job.state !== 'queued') continue
      if (job.priority === 'navigation' || (ready && allowed && stats().running < concurrency)) start(job)
    }
  }
  function attach(job: Job): PreloadHandle {
    let settled = false
    let resolve!: (result: PreloadOutcome) => void
    const done = new Promise<PreloadOutcome>((complete) => { resolve = complete })
    const interest: Interest = { settle(result) { if (!settled) { settled = true; resolve(result) } } }
    job.interests.add(interest)
    return { done, cancel() {
      if (settled) return
      job.interests.delete(interest)
      interest.settle({ status: 'canceled' })
      if (job.state === 'queued' && job.interests.size === 0) finish(job, { status: 'canceled' }, true)
    } }
  }
  const skipped = (reason: 'queue-full' | 'disposed'): PreloadHandle => ({ done: Promise.resolve({ status: 'skipped', reason }), cancel() {} })
  function clear() {
    clearing = true
    for (const job of [...jobs.values()]) finish(job, { status: 'canceled' }, true)
    clearing = false
  }
  return {
    schedule(task, priority = 'background') {
      if (!task || typeof task.key !== 'string' || !task.key.trim() || task.key.length > 512 || typeof task.run !== 'function' || !Object.hasOwn(rank, priority)) {
        throw new PreloadError('invalid-task', 'A task requires a bounded nonempty key, a run function and a known priority')
      }
      if (disposed || clearing) return skipped('disposed')
      const existing = jobs.get(task.key)
      if (existing) {
        if (rank[priority] > rank[existing.priority]) existing.priority = priority
        const handle = attach(existing); pump(); return handle
      }
      if (priority !== 'navigation' && stats().queued >= maxQueued) {
        const victim = [...jobs.values()].find((job) => job.state === 'queued' && rank[job.priority] < rank[priority])
        if (!victim) return skipped('queue-full')
        // Admission is atomic with respect to the queue; don't pump the old queue mid-eviction.
        clearing = true; finish(victim, { status: 'skipped', reason: 'queue-full' }, true); clearing = false
      }
      const job: Job = { task, priority, order: order++, state: 'queued', signal: new AbortController(), interests: new Set() }
      jobs.set(task.key, job)
      const handle = attach(job); emit(job, 'queued'); pump(); return handle
    },
    setReady(value) { if (typeof value !== 'boolean') throw new PreloadError('invalid-options', 'ready must be boolean'); ready = value; pump() },
    setAllowed(value) { if (typeof value !== 'boolean') throw new PreloadError('invalid-options', 'allowed must be boolean'); allowed = value; pump() },
    clear,
    dispose() { disposed = true; clear() },
    stats,
  }
}
