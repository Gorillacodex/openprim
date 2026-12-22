// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createVisiblePoll, type VisiblePoll, type VisiblePollOptions } from './visible-poll'

const SECOND = 1000
const polls: VisiblePoll[] = []
let visibility: DocumentVisibilityState

function poll(run: (signal: AbortSignal) => unknown, options: Partial<VisiblePollOptions> = {}): VisiblePoll {
  const created = createVisiblePoll(run, { intervalMs: 10 * SECOND, ...options })
  polls.push(created)
  return created
}
function show(state: DocumentVisibilityState): void {
  visibility = state
  document.dispatchEvent(new Event('visibilitychange'))
}
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms)
/** A run that stays in flight until the test settles it. */
function pending() {
  const calls: Array<{ signal: AbortSignal; resolve: () => void; reject: (error: unknown) => void }> = []
  const run = vi.fn((signal: AbortSignal) => new Promise<void>((resolve, reject) => { calls.push({ signal, resolve, reject }) }))
  return { run, calls }
}

beforeEach(() => {
  vi.useFakeTimers()
  visibility = 'visible'
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
})
afterEach(() => {
  for (const created of polls.splice(0)) created.stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('interval', () => {
  it('waits one interval before the first run and between runs, for a sync and an async run', async () => {
    const sync = vi.fn(), async = vi.fn(async () => undefined)
    poll(sync); poll(async)
    await advance(10 * SECOND - 1)
    expect(sync).not.toHaveBeenCalled(); expect(async).not.toHaveBeenCalled()
    await advance(1)
    expect(sync).toHaveBeenCalledTimes(1); expect(async).toHaveBeenCalledTimes(1)
    await advance(20 * SECOND)
    expect(sync).toHaveBeenCalledTimes(3); expect(async).toHaveBeenCalledTimes(3)
  })

  it('starts the next wait when a slow run settles, so runs never overlap', async () => {
    const { run, calls } = pending()
    poll(run)
    await advance(10 * SECOND)
    await advance(60 * SECOND)
    expect(run).toHaveBeenCalledTimes(1)
    calls[0]!.resolve()
    await advance(10 * SECOND - 1)
    expect(run).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('immediate runs at once and then keeps the interval', async () => {
    const run = vi.fn()
    poll(run, { immediate: true })
    await advance(0)
    expect(run).toHaveBeenCalledTimes(1)
    await advance(10 * SECOND)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('lets the first immediate run use the handle, and never starts it when stopped in the same tick', async () => {
    const onError = vi.fn()
    const run = vi.fn(() => { own.stop() })
    const own: VisiblePoll = poll(run, { immediate: true, onError })
    await advance(30 * SECOND)
    expect(run).toHaveBeenCalledTimes(1); expect(onError).not.toHaveBeenCalled()

    const unwanted = vi.fn()
    poll(unwanted, { immediate: true }).stop()
    await advance(30 * SECOND)
    expect(unwanted).not.toHaveBeenCalled()
  })

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 31, 2 ** 31 - 0.5, '1000' as unknown as number])('refuses intervalMs %s', (intervalMs) => {
    expect(() => poll(vi.fn(), { intervalMs })).toThrow(RangeError)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('accepts 2^31 - 1 ms without firing at once, and rounds a fraction up', async () => {
    const longest = vi.fn(), fraction = vi.fn()
    poll(longest, { intervalMs: 2 ** 31 - 1 })
    const short = poll(fraction, { intervalMs: 1.5 })
    await advance(1)
    expect(fraction).not.toHaveBeenCalled()
    await advance(1)
    expect(fraction).toHaveBeenCalledTimes(1)
    short.stop()
    await advance(2 ** 31 - 4)
    expect(longest).not.toHaveBeenCalled()
    await advance(1)
    expect(longest).toHaveBeenCalledTimes(1)
  })

  it('refuses a run or an onError that is not a function', () => {
    expect(() => poll(undefined as never)).toThrow(TypeError)
    expect(() => poll(vi.fn(), { onError: 'log' as never })).toThrow(TypeError)
  })
})

describe('visibility', () => {
  it('runs nothing while hidden, and once at once when shown after a run came due', async () => {
    const run = vi.fn()
    poll(run)
    show('hidden')
    await advance(3600 * SECOND)
    expect(run).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0)
    show('visible')
    await advance(0)
    expect(run).toHaveBeenCalledTimes(1)
    await advance(10 * SECOND - 1)
    expect(run).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('waits out the rest of the interval when no run came due while hidden', async () => {
    const run = vi.fn()
    poll(run)
    await advance(2 * SECOND)
    show('hidden')
    await advance(5 * SECOND)
    show('visible')
    await advance(3 * SECOND - 1)
    expect(run).not.toHaveBeenCalled()
    await advance(1)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('does not add runs or move the due time for many flips, before a run, when due and in flight', async () => {
    const { run, calls } = pending()
    const flip = () => { for (let i = 0; i < 20; i++) { show('hidden'); show('visible') } }
    poll(run)
    await advance(9 * SECOND)
    flip()
    await advance(SECOND - 1)
    expect(run).not.toHaveBeenCalled()
    show('hidden')
    await advance(SECOND)
    flip()
    await advance(0)
    expect(run).toHaveBeenCalledTimes(1)
    await advance(30 * SECOND)
    flip()
    await advance(0)
    expect(run).toHaveBeenCalledTimes(1)
    calls[0]!.resolve()
    await advance(0)
    flip()
    await advance(10 * SECOND - 1)
    expect(run).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('lets a run in flight finish when the tab hides, and counts the next interval from its end', async () => {
    const { run, calls } = pending()
    poll(run, { immediate: true })
    await advance(0)
    show('hidden')
    await advance(20 * SECOND)
    expect(calls[0]!.signal.aborted).toBe(false)
    calls[0]!.resolve()
    await advance(4 * SECOND)
    show('visible')
    await advance(6 * SECOND - 1)
    expect(run).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('runs once when shown after the browser suspended the timer past the due time', async () => {
    const run = vi.fn()
    poll(run)
    show('hidden')
    vi.setSystemTime(Date.now() + 3600 * SECOND)
    show('visible')
    await advance(0)
    expect(run).toHaveBeenCalledTimes(1)
    await advance(10 * SECOND - 1)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('keeps the interval when the clock is set back', async () => {
    const run = vi.fn()
    poll(run)
    vi.setSystemTime(Date.now() - 3600 * SECOND)
    show('hidden'); show('visible')
    await advance(10 * SECOND)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('created in a hidden tab, an immediate run waits for the tab to be shown', async () => {
    const run = vi.fn()
    visibility = 'hidden'
    poll(run, { immediate: true })
    await advance(5 * SECOND)
    expect(run).not.toHaveBeenCalled()
    show('visible')
    await advance(0)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('polls as if visible where visibility cannot be read or observed', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => { throw new Error('denied') })
    const unreadable = vi.fn()
    poll(unreadable)
    await advance(10 * SECOND)
    expect(unreadable).toHaveBeenCalledTimes(1)

    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    vi.spyOn(document, 'addEventListener').mockImplementation(() => { throw new Error('denied') })
    vi.spyOn(document, 'removeEventListener').mockImplementation(() => { throw new Error('denied') })
    const unobservable = vi.fn()
    const own = poll(unobservable)
    await advance(10 * SECOND)
    expect(unobservable).toHaveBeenCalledTimes(1)
    expect(() => own.stop()).not.toThrow()
  })
})

describe('refresh', () => {
  it('runs now and restarts the interval', async () => {
    const run = vi.fn()
    const own = poll(run)
    await advance(9 * SECOND)
    own.refresh()
    await advance(0)
    expect(run).toHaveBeenCalledTimes(1)
    await advance(10 * SECOND - 1)
    expect(run).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('shares a run in flight, also when called twice or by the run itself', async () => {
    const { run, calls } = pending()
    const own = poll(run)
    own.refresh(); own.refresh()
    await advance(SECOND)
    own.refresh()
    await advance(0)
    expect(run).toHaveBeenCalledTimes(1)
    calls[0]!.resolve()
    await advance(10 * SECOND - 1)
    expect(run).toHaveBeenCalledTimes(1)

    // Bounded, so that a poll without the guard fails here instead of looping.
    const self = vi.fn(() => { if (self.mock.calls.length < 5) recursive.refresh() })
    const recursive: VisiblePoll = poll(self, { immediate: true })
    await advance(0)
    expect(self).toHaveBeenCalledTimes(1)
  })

  it('in a hidden tab runs nothing, then once when the tab is shown', async () => {
    const run = vi.fn()
    const own = poll(run)
    show('hidden')
    own.refresh(); own.refresh()
    await advance(SECOND)
    expect(run).not.toHaveBeenCalled()
    show('visible')
    await advance(0)
    expect(run).toHaveBeenCalledTimes(1)
    await advance(10 * SECOND - 1)
    expect(run).toHaveBeenCalledTimes(1)
  })
})

describe('stop', () => {
  it('clears the timer and the listener, and nothing runs afterwards', async () => {
    const add = vi.spyOn(document, 'addEventListener'), remove = vi.spyOn(document, 'removeEventListener')
    const run = vi.fn()
    const own = poll(run)
    own.stop(); own.stop()
    expect(vi.getTimerCount()).toBe(0)
    expect(add).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith(...add.mock.calls[0]!)
    own.refresh(); show('hidden'); show('visible')
    await advance(60 * SECOND)
    expect(run).not.toHaveBeenCalled(); expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['resolve', 'reject'] as const)('aborts a run in flight and does not report when it then %ss', async (outcome) => {
    const { run, calls } = pending()
    const onError = vi.fn()
    const own = poll(run, { immediate: true, onError })
    await advance(0)
    own.stop()
    expect(calls[0]!.signal.aborted).toBe(true)
    calls[0]![outcome](new Error('late'))
    await advance(0)
    expect(vi.getTimerCount()).toBe(0)
    await advance(60 * SECOND)
    expect(onError).not.toHaveBeenCalled(); expect(run).toHaveBeenCalledTimes(1)
  })
})

describe('failures', () => {
  it('reports a throw and a rejection to onError and keeps polling', async () => {
    const thrown = new Error('sync'), rejected = new Error('async')
    const run = vi.fn<() => unknown>().mockImplementationOnce(() => { throw thrown }).mockRejectedValueOnce(rejected)
    const onError = vi.fn()
    poll(run, { onError })
    await advance(10 * SECOND)
    expect(onError.mock.calls).toEqual([[thrown]])
    await advance(10 * SECOND)
    expect(onError.mock.calls).toEqual([[thrown], [rejected]])
    await advance(10 * SECOND)
    expect(run).toHaveBeenCalledTimes(3); expect(onError).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['is absent', undefined],
    ['throws', () => { throw new Error('reporter') }],
    ['rejects', async () => { throw new Error('reporter') }],
  ])('has no unhandled rejection and keeps polling when onError %s', async (_name, onError) => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const run = vi.fn(async () => { throw new Error('run') })
      const own = poll(run, { onError })
      await advance(20 * SECOND)
      expect(run).toHaveBeenCalledTimes(2)
      own.stop()
      vi.useRealTimers()
      // Node reports an unhandled rejection once the microtasks are done: one real macrotask turn shows it.
      await new Promise((resolve) => setImmediate(resolve))
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })

  it('does not wait for a slow onError', async () => {
    const run = vi.fn(() => { throw new Error('run') })
    poll(run, { onError: () => new Promise<void>(() => undefined) })
    await advance(20 * SECOND)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('onError may stop the poll, and its refresh shares the failed run instead of looping', async () => {
    const failing = vi.fn(() => { throw new Error('run') })
    const stopped: VisiblePoll = poll(failing, { onError: () => stopped.stop() })
    await advance(60 * SECOND)
    expect(failing).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0)

    const retried = vi.fn(() => { throw new Error('run') })
    const own: VisiblePoll = poll(retried, { onError: () => { if (retried.mock.calls.length < 5) own.refresh() } })
    await advance(10 * SECOND)
    expect(retried).toHaveBeenCalledTimes(1)
    await advance(10 * SECOND)
    expect(retried).toHaveBeenCalledTimes(2)
  })
})
