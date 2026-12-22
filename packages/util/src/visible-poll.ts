/**
 * A browser poll that asks only while its tab is shown and never overlaps itself. Importing this module reads no browser
 * global; `document` is looked up when a poll is created.
 */

/** The largest delay a timer keeps. Browsers and Node fire a longer one at once, so a longer interval is refused. */
const MAX_INTERVAL_MS = 2_147_483_647

export interface VisiblePollOptions {
  /** The wait between the end of one run and the start of the next: a positive finite number, rounded up to a whole ms, at most 2^31 - 1. */
  intervalMs: number
  /** Makes the first run due at once instead of after one interval. Default false. */
  immediate?: boolean | undefined
  /** Gets what a run threw or rejected with; polling goes on. Its own failure is ignored. Without it, failures are ignored. */
  onError?: ((error: unknown) => void) | undefined
}

export interface VisiblePoll {
  /**
   * Runs now and restarts the interval. While a run is in flight no second one starts: the call shares that run, whose
   * answer may predate the call. A failed run still counts during `onError`, so a call from there is not a retry. In a
   * hidden tab with no run in flight, one run waits until the tab is shown.
   */
  refresh(): void
  /** Ends the poll for good and aborts the signal of a run in flight, whose outcome is then ignored. Safe to call again. */
  stop(): void
}

function wholeMs(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new RangeError('intervalMs must be a positive finite number')
  const ms = Math.ceil(value)
  if (ms > MAX_INTERVAL_MS) throw new RangeError('intervalMs must be at most ' + MAX_INTERVAL_MS + ' ms')
  return ms
}

/**
 * Calls `run` every `intervalMs` while the tab is shown. The next wait starts when a run settles, so a run that never
 * settles ends the polling: give it a deadline of its own. A run in flight when the tab hides is left to finish.
 *
 * Without a `document` (a server render, a worker) the poll is inert: no timer, no run, and both methods do nothing.
 * Where visibility cannot be read or observed, the tab counts as shown.
 */
export function createVisiblePoll(run: (signal: AbortSignal) => unknown, options: VisiblePollOptions): VisiblePoll {
  const intervalMs = wholeMs(options.intervalMs)
  const { onError } = options
  if (typeof run !== 'function') throw new TypeError('run must be a function')
  if (onError !== undefined && typeof onError !== 'function') throw new TypeError('onError must be a function')
  if (typeof document === 'undefined') return { refresh() {}, stop() {} }

  let timer: ReturnType<typeof setTimeout> | undefined
  let running: AbortController | undefined
  let dueAt = 0
  let observed = true
  let stopped = false

  const hidden = () => {
    try { return observed && document.visibilityState === 'hidden' } catch { return false }
  }
  const wait = () => {
    dueAt = Date.now() + intervalMs
    timer = setTimeout(start, intervalMs)
  }
  // Every trigger ends here: the timer, a shown tab, refresh and immediate.
  const start = () => {
    if (stopped || running) return
    clearTimeout(timer)
    if (hidden()) {
      dueAt = 0 // Due: onVisibility starts it.
      return
    }
    const { signal } = (running = new AbortController())
    // In a microtask, so that the caller of an immediate poll holds the handle before the first run.
    void Promise.resolve().then(() => signal.aborted ? undefined : run(signal)).catch(report).then(() => {
      running = undefined
      if (!stopped) wait()
    })
  }
  // The failed run still counts as running here, so an onError that calls refresh cannot loop without a wait.
  const report = (error: unknown) => {
    if (!stopped) void (async () => onError?.(error))().catch(() => undefined)
  }
  // The timer is left alone, and the clock can only bring a run forward: a suspended tab's timer may be late.
  const onVisibility = () => { if (!hidden() && Date.now() >= dueAt) start() }

  try { document.addEventListener('visibilitychange', onVisibility) } catch { observed = false }
  if (options.immediate) start()
  else wait()

  return {
    refresh: start,
    stop() {
      stopped = true
      clearTimeout(timer)
      try { document.removeEventListener('visibilitychange', onVisibility) } catch { /* onVisibility also checks stopped. */ }
      running?.abort()
    },
  }
}
