import { describe, expect, it, vi } from 'vitest'
import {
  AuthError, FatalError, GenerationControlError, GenerationResponseError, QuotaExhaustedError, RateLimitError, TransientError,
  callWithRetry, failureReasonOf, isTransientFailure, parseRetryAfter, withRetry,
  type AIAdapter, type AIRequest, type ProviderFailure, type RetryPolicy,
} from './index.js'

// Trying a call again before the host reports it: only a passing failure (down, overloaded, not reached, no answer in time;
// a 429 the provider says to retry soon), within one budget, with exponential backoff and jitter. A clock that moves only
// when the test waits, so the budget arithmetic is exact.

const busy = (failure: Partial<ProviderFailure> = {}) => new TransientError('busy', 'p', undefined, { reason: 'unavailable', httpStatus: 503, status: 'UNAVAILABLE', ...failure })
const fakeClock = () => {
  let at = 1_000_000
  const waits: number[] = []
  return {
    now: () => at,
    sleep: async (ms: number) => { waits.push(ms); at += ms },
    advance: (ms: number) => { at += ms },
    waits,
  }
}
const policyOf = (clock: ReturnType<typeof fakeClock>, extra: Partial<RetryPolicy> = {}): RetryPolicy =>
  ({ budgetMs: 20_000, now: clock.now, sleep: clock.sleep, random: () => 0.5, ...extra })

describe('isTransientFailure', () => {
  it.each([
    ['503 UNAVAILABLE', busy(), true],
    ['500', new TransientError('x', 'p', undefined, { reason: 'unavailable', httpStatus: 500 }), true],
    ['504', new TransientError('x', 'p', undefined, { reason: 'unavailable', httpStatus: 504 }), true],
    ['not reached', new TransientError('x', 'p', undefined, { reason: 'network' }), true],
    ['no answer in time', new TransientError('x', 'p', undefined, { reason: 'timeout' }), true],
    ['a deadline passed', new GenerationControlError('deadline_exceeded', 'p'), true],
    ['a bare TransientError', new TransientError('x'), true],
    ['429 quota, retry in 3 s', new QuotaExhaustedError('x', 'p', undefined, { reason: 'quota', httpStatus: 429, retryAfterMs: 3_000 }), true],
    ['429 rate limit, retry in 1 s', new RateLimitError('x', 'p', undefined, { reason: 'rate_limit', httpStatus: 429, retryAfterMs: 1_000 }), true],
    ['429 quota, retry in 40 s', new QuotaExhaustedError('x', 'p', undefined, { reason: 'quota', httpStatus: 429, retryAfterMs: 40_000 }), false],
    ['429 quota, no delay given', new QuotaExhaustedError('x', 'p', undefined, { reason: 'quota', httpStatus: 429 }), false],
    ['429 billing (credits used up), even with a delay', new QuotaExhaustedError('x', 'p', undefined, { reason: 'billing', httpStatus: 429, retryAfterMs: 1_000 }), false],
    ['402 billing', new FatalError('x', 'p', undefined, { reason: 'billing', httpStatus: 402 }), false],
    ['a refused key', new AuthError('x', 'p', undefined, { reason: 'key_invalid', httpStatus: 400 }), false],
    ['access denied', new AuthError('x', 'p', undefined, { reason: 'permission_denied', httpStatus: 403 }), false],
    ['a model not there', new FatalError('x', 'p', undefined, { reason: 'model_not_found', httpStatus: 404 }), false],
    ['a bad request', new FatalError('x', 'p', undefined, { reason: 'bad_request', httpStatus: 400 }), false],
    ['a blocked reply', new GenerationResponseError('p', { reason: 'blocked' }), false],
    ['a reply that is not JSON', new GenerationResponseError('p', { reason: 'invalid_json' }), false],
    ['a cancelled call', new GenerationControlError('canceled', 'p'), false],
    ["a host's own error", new Error('budget'), false],
  ] as const)('%s: %s', (_label, error, transient) => {
    expect(isTransientFailure(error)).toBe(transient)
  })

  it('the longest wait honoured is the caller\'s', () => {
    const error = new QuotaExhaustedError('x', 'p', undefined, { reason: 'quota', retryAfterMs: 8_000 })
    expect(isTransientFailure(error)).toBe(false)
    expect(isTransientFailure(error, 10_000)).toBe(true)
  })

  it('failureReasonOf reads the reason, else the class', () => {
    expect(failureReasonOf(busy())).toBe('unavailable')
    expect(failureReasonOf(new RateLimitError('x'))).toBe('rate_limit')
    expect(failureReasonOf(new QuotaExhaustedError('x'))).toBe('quota')
    expect(failureReasonOf(new FatalError('x'))).toBeUndefined()
    expect(failureReasonOf('no')).toBeUndefined()
  })
})

describe('parseRetryAfter', () => {
  it('reads seconds and HTTP dates', () => {
    expect(parseRetryAfter('3')).toBe(3_000)
    expect(parseRetryAfter(' 1.5 ')).toBe(1_500)
    expect(parseRetryAfter(new Date(10_000).toUTCString(), 4_000)).toBe(6_000)
    expect(parseRetryAfter(null)).toBeUndefined()
    expect(parseRetryAfter('soon')).toBeUndefined()
    expect(parseRetryAfter('-1')).toBeUndefined()
  })
})

describe('callWithRetry', () => {
  it('tries again after a passing failure and answers the try that worked', async () => {
    const clock = fakeClock()
    const attempt = vi.fn().mockRejectedValueOnce(busy()).mockRejectedValueOnce(busy()).mockResolvedValueOnce('done')
    await expect(callWithRetry(attempt, policyOf(clock))).resolves.toBe('done')
    expect(attempt).toHaveBeenCalledTimes(3)
    // Equal jitter at random 0.5: three quarters of 500, then of 1 000.
    expect(clock.waits).toEqual([375, 750])
  })

  it('gives each try what is left of the budget', async () => {
    const clock = fakeClock()
    const given: number[] = []
    const attempt = vi.fn(async (timeoutMs: number) => {
      given.push(timeoutMs)
      clock.advance(2_000)
      throw busy()
    })
    await expect(callWithRetry(attempt, policyOf(clock, { budgetMs: 10_000 }))).rejects.toThrow('busy')
    expect(given).toEqual([10_000, 10_000 - 2_000 - 375, 10_000 - 2_000 - 375 - 2_000 - 750])
  })

  it('stops after the tries and throws the last failure as it was', async () => {
    const clock = fakeClock()
    const last = busy({ providerMessage: 'This model is currently experiencing high demand.' })
    const attempt = vi.fn().mockRejectedValueOnce(busy()).mockRejectedValueOnce(busy()).mockRejectedValueOnce(last)
    await expect(callWithRetry(attempt, policyOf(clock))).rejects.toBe(last)
    expect(attempt).toHaveBeenCalledTimes(3)
  })

  it('never tries again after a failure that is not passing', async () => {
    const clock = fakeClock()
    for (const error of [
      new FatalError('x', 'p', undefined, { reason: 'billing', httpStatus: 402 }),
      new AuthError('x', 'p', undefined, { reason: 'key_invalid' }),
      new GenerationResponseError('p', { reason: 'blocked' }),
      new FatalError('x', 'p', undefined, { reason: 'model_not_found', httpStatus: 404 }),
      new Error('the host refused the call'),
    ]) {
      const attempt = vi.fn().mockRejectedValue(error)
      await expect(callWithRetry(attempt, policyOf(clock))).rejects.toBe(error)
      expect(attempt).toHaveBeenCalledTimes(1)
    }
    expect(clock.waits).toEqual([])
  })

  it('waits as long as the provider asked when it asked', async () => {
    const clock = fakeClock()
    const attempt = vi.fn().mockRejectedValueOnce(new QuotaExhaustedError('x', 'p', undefined, { reason: 'quota', httpStatus: 429, retryAfterMs: 2_400 })).mockResolvedValueOnce('ok')
    await expect(callWithRetry(attempt, policyOf(clock))).resolves.toBe('ok')
    expect(clock.waits).toEqual([2_400])
  })

  it('backs off exponentially, capped, with jitter between half and the whole wait', async () => {
    const low = fakeClock()
    const high = fakeClock()
    const failing = () => vi.fn().mockRejectedValue(busy())
    await expect(callWithRetry(failing(), policyOf(low, { attempts: 5, baseDelayMs: 1_000, maxDelayMs: 3_000, budgetMs: 60_000, random: () => 0 }))).rejects.toThrow()
    await expect(callWithRetry(failing(), policyOf(high, { attempts: 5, baseDelayMs: 1_000, maxDelayMs: 3_000, budgetMs: 60_000, random: () => 0.999999 }))).rejects.toThrow()
    expect(low.waits).toEqual([500, 1_000, 1_500, 1_500])
    expect(high.waits).toEqual([1_000, 2_000, 3_000, 3_000])
  })

  it('starts no wait or try the budget cannot fit', async () => {
    const clock = fakeClock()
    const attempt = vi.fn(async () => {
      clock.advance(4_000)
      throw busy()
    })
    // 5 000 ms: the first try takes 4 000, leaving 1 000; a wait of 375 would leave less than the 1 000 a try needs.
    await expect(callWithRetry(attempt, policyOf(clock, { budgetMs: 5_000 }))).rejects.toThrow('busy')
    expect(attempt).toHaveBeenCalledTimes(1)
    expect(clock.waits).toEqual([])
  })

  it('calls onRetry with the reason and the wait, never the provider text', async () => {
    const clock = fakeClock()
    const seen: unknown[] = []
    const attempt = vi.fn().mockRejectedValueOnce(busy({ providerMessage: 'secret-ish words' })).mockResolvedValueOnce(1)
    await callWithRetry(attempt, policyOf(clock, { onRetry: info => seen.push(info) }))
    expect(seen).toEqual([{ attempt: 1, reason: 'unavailable', delayMs: 375 }])
  })
})

describe('withRetry', () => {
  const request: AIRequest = { model: 'm', messages: [{ role: 'user', content: 'hi' }] }
  const answer = { content: 'ok', model: 'm', provider: 'p', usage: { promptTokens: 1, completionTokens: 1 } }

  it('retries the adapter\'s call, each try a call of the inner adapter', async () => {
    const clock = fakeClock()
    const call = vi.fn().mockRejectedValueOnce(busy()).mockResolvedValueOnce(answer)
    const adapter: AIAdapter = { provider: 'p', call }
    await expect(withRetry(adapter, policyOf(clock)).call(request)).resolves.toEqual(answer)
    expect(call).toHaveBeenCalledTimes(2)
    expect(call.mock.calls[0]![0]).toEqual(request)
  })

  it('gives an adapter that supports deadlines the time left as deadlineMs', async () => {
    const clock = fakeClock()
    const call = vi.fn().mockRejectedValueOnce(busy()).mockResolvedValueOnce(answer)
    const adapter: AIAdapter = { provider: 'p', call, supportsDeadline: true }
    await withRetry(adapter, policyOf(clock, { budgetMs: 10_000 })).call(request)
    expect(call.mock.calls.map(([req]) => (req as AIRequest).deadlineMs)).toEqual([1_000_000 + 10_000, 1_000_000 + 10_000])
    expect(adapter.supportsDeadline).toBe(true)
  })

  it('keeps an earlier deadline of the request', async () => {
    const clock = fakeClock()
    const call = vi.fn().mockResolvedValueOnce(answer)
    await withRetry({ provider: 'p', call, supportsDeadline: true }, policyOf(clock)).call({ ...request, deadlineMs: 1_000_000 + 5_000 })
    expect((call.mock.calls[0]![0] as AIRequest).deadlineMs).toBe(1_000_000 + 5_000)
  })

  it('retries callWithMetadata too, and keeps the adapter\'s other fields', async () => {
    const clock = fakeClock()
    const meta = { ...answer, usage: null, metadata: {} as never }
    const callWithMetadata = vi.fn().mockRejectedValueOnce(busy()).mockResolvedValueOnce(meta)
    const wrapped = withRetry({ provider: 'p', call: vi.fn(), callWithMetadata, supportsJsonOutput: true }, policyOf(clock))
    await expect(wrapped.callWithMetadata!(request)).resolves.toBe(meta)
    expect(callWithMetadata).toHaveBeenCalledTimes(2)
    expect(wrapped).toMatchObject({ provider: 'p', supportsJsonOutput: true })
  })

  it('a try that outlives the time left is a timeout, and no try starts after the budget', async () => {
    vi.useFakeTimers()
    try {
      let calls = 0
      const call = vi.fn(() => (++calls === 1 ? new Promise<never>(() => {}) : Promise.resolve(answer)))
      const done = withRetry({ provider: 'p', call }, { budgetMs: 10_000, baseDelayMs: 100, random: () => 0 }).call(request)
      const settled = expect(done).rejects.toMatchObject({ failure: { reason: 'timeout' } })
      await vi.advanceTimersByTimeAsync(10_000)
      // The first try took the whole budget: no time is left for another, so the timeout is the answer.
      await settled
      expect(call).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
