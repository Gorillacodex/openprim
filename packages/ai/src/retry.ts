import {
  AIError, GenerationControlError, QuotaExhaustedError, RateLimitError, TransientError, withTimeout,
  type AIAdapter, type AIRequest, type ProviderFailureReason,
} from './index.js'

/**
 * Retrying a call that failed for a passing reason, before the host reports it: the provider down or overloaded (5xx), not
 * reached, or no answer in time; and too many requests or a per-minute quota (429) when the provider says when to try again
 * (`retryAfterMs`: Google's RetryInfo, a Retry-After header) and that is soon enough. Never a refused or unknown key, access
 * denied, billing, a model that is not there, a blocked or unusable reply, a bad request or a control error: another try gets
 * the same answer. Decided by the failure's reason (`ProviderFailure`), not by `retryable`: Google's billing answer on a
 * 429 is a QuotaExhaustedError, which is retryable for a fallback chain but never worth trying again.
 */
export type RetryPolicy = {
  /** The whole time the tries may take, waits included (ms); each try's own deadline is what is left of it. */
  budgetMs: number
  /**
   * The caller's own deadline, absolute ms on the clock `now` (Date.now by default, as AIRequest.deadlineMs). The tries end at
   * the earlier of it and the budget's end: no try starts after it, no wait runs past it, each try's time ends by it.
   * withRetry takes the request's `deadlineMs` (with this one, the earlier of the two).
   */
  deadlineMs?: number
  /** Tries at most, the first included (default 3). */
  attempts?: number
  /** The first wait before a try again (ms, default 500); each next wait doubles it, with jitter. */
  baseDelayMs?: number
  /** The longest wait between tries (ms, default 4 000). */
  maxDelayMs?: number
  /** The longest wait the provider may ask for (`retryAfterMs`) that is still honoured (ms, default 5 000); a longer one is final. */
  maxRetryAfterMs?: number
  /**
   * A try is not started with less time than this left (ms, default 1 000), the first try included: a budget shorter than this
   * makes no call at all.
   */
  minAttemptMs?: number
  /**
   * The caller's cancel. Checked before every try, the first included; a cancel during the wait between tries ends it at once.
   * Either way no further try starts and GenerationControlError('canceled') is thrown. withRetry uses the request's `signal`.
   */
  signal?: AbortSignal
  /** Called before each wait (no provider text: the reason and the wait). */
  onRetry?: (info: { attempt: number; reason: ProviderFailureReason; delayMs: number }) => void
  /** For tests: the clock, the wait (given the cancel signal; it may ignore it, the cancel still ends the wait) and the jitter's random source. */
  now?: () => number
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  random?: () => number
}

const RETRIED_ALWAYS: ReadonlySet<ProviderFailureReason> = new Set(['unavailable', 'network', 'timeout'])
const RETRIED_WHEN_TOLD: ReadonlySet<ProviderFailureReason> = new Set(['quota', 'rate_limit'])

/**
 * The reason a failure is known by: its `failure.reason` when the adapter gave one, else what its class says (a deadline
 * passed is a timeout, a bare TransientError unavailable, RateLimitError rate_limit, QuotaExhaustedError quota). Undefined
 * for anything that is not an AIError (a host's own error, such as its budget refusing the call), which is never retried.
 */
export function failureReasonOf(error: unknown): ProviderFailureReason | undefined {
  if (!(error instanceof AIError)) return undefined
  if (error.failure?.reason !== undefined) return error.failure.reason
  if (error instanceof GenerationControlError) return error.code === 'deadline_exceeded' ? 'timeout' : undefined
  if (error instanceof TransientError) return 'unavailable'
  if (error instanceof RateLimitError) return 'rate_limit'
  if (error instanceof QuotaExhaustedError) return 'quota'
  return undefined
}

/**
 * Whether a failure is a passing one, worth another try (the reasons above): 'unavailable', 'network' and 'timeout' always;
 * 'quota' and 'rate_limit' only when the provider asked to wait at most `maxRetryAfterMs`.
 */
export function isTransientFailure(error: unknown, maxRetryAfterMs = 5_000): boolean {
  const reason = failureReasonOf(error)
  if (reason === undefined) return false
  if (RETRIED_ALWAYS.has(reason)) return true
  const asked = (error as AIError).failure?.retryAfterMs
  return RETRIED_WHEN_TOLD.has(reason) && asked !== undefined && asked <= maxRetryAfterMs
}

/** A Retry-After header's wait in ms (seconds, or an HTTP date from `now`); undefined when absent or not a wait. */
export function parseRetryAfter(raw: string | null | undefined, now: number = Date.now()): number | undefined {
  if (!raw) return undefined
  const value = raw.trim()
  const delay = /^\d+(?:\.\d+)?$/.test(value) ? Number(value) * 1_000 : Date.parse(value) - now
  return Number.isFinite(delay) && delay >= 0 && delay <= 2_147_483_647 ? Math.ceil(delay) : undefined
}

/** A wait of `ms` that ends early, clearing its timer, when `signal` aborts (the caller then rejects; see waitFor). */
const defaultSleep = (ms: number, signal?: AbortSignal) => new Promise<void>(resolve => {
  const stop = () => { clearTimeout(timer); resolve() }
  const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve() }, ms)
  signal?.addEventListener('abort', stop, { once: true })
})

/** Bound the wait even when an injected sleep ignores cancellation or never settles. */
async function waitFor(
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>,
  ms: number,
  signal: AbortSignal | undefined,
  remainingMs: () => number,
  lastError: unknown,
): Promise<void> {
  if (signal?.aborted) throw new GenerationControlError('canceled')
  if (remainingMs() <= 0) throw lastError

  let timer: ReturnType<typeof setTimeout> | undefined
  let cancel: (() => void) | undefined
  const interrupted = new Promise<never>((_, reject) => {
    cancel = () => reject(new GenerationControlError('canceled'))
    signal?.addEventListener('abort', cancel, { once: true })
    const arm = () => {
      const remaining = remainingMs()
      if (remaining <= 0) reject(lastError)
      else timer = setTimeout(arm, Math.min(Math.ceil(remaining), 2_147_483_647))
    }
    arm()
  })
  try {
    await Promise.race([Promise.resolve().then(() => {
      if (signal?.aborted) throw new GenerationControlError('canceled')
      if (remainingMs() <= 0) throw lastError
      return sleep(ms, signal)
    }), interrupted])
  } finally {
    clearTimeout(timer)
    if (cancel) signal?.removeEventListener('abort', cancel)
  }
}

/**
 * Runs `attempt` until it succeeds, fails for a reason that is not passing (isTransientFailure), or the tries or the budget
 * run out; then throws the last failure as it was. `attempt` gets the time it may take (what is left of the budget and the
 * deadline), its index, and the absolute moment that time ends (`endMs`, on the policy's clock), and must keep to it. The wait before try n+1 is the provider's `retryAfterMs` when it gave one, else `baseDelayMs`·2^(n-1) capped
 * at `maxDelayMs`, with equal jitter (half fixed, half random).
 *
 * Immediately before every try, the first included, the cancel (`signal`) and the clock are checked: a cancelled caller gets
 * GenerationControlError('canceled'), and with less than `minAttemptMs` left no try starts (a zero budget makes no call): the
 * last failure is thrown, or GenerationControlError('deadline_exceeded') when there was none. A wait starts only when a try
 * still fits after it, and the cancel ends it at once; a wait that runs longer than asked is caught by the check after it.
 */
export async function callWithRetry<T>(attempt: (timeoutMs: number, index: number, endMs: number) => Promise<T>, policy: RetryPolicy): Promise<T> {
  const now = policy.now ?? Date.now
  const sleep = policy.sleep ?? defaultSleep
  const random = policy.random ?? Math.random
  const attempts = Math.max(1, Math.floor(policy.attempts ?? 3))
  const base = policy.baseDelayMs ?? 500
  const maxDelay = policy.maxDelayMs ?? 4_000
  const maxRetryAfter = policy.maxRetryAfterMs ?? 5_000
  const minAttempt = Math.max(1, policy.minAttemptMs ?? 1_000)
  const signal = policy.signal
  const budgetEnd = now() + (Number.isFinite(policy.budgetMs) ? Math.max(0, policy.budgetMs) : 0)
  // The whole operation ends at the earlier of the budget's end and the caller's deadline.
  const end = typeof policy.deadlineMs === 'number' && !Number.isNaN(policy.deadlineMs) ? Math.min(budgetEnd, policy.deadlineMs) : budgetEnd
  let failed: { error: unknown } | undefined
  for (let index = 0; ; index++) {
    // Immediately before every try: the caller still waits, and a try still fits in what is left.
    if (signal?.aborted) throw new GenerationControlError('canceled')
    const left = end - now()
    if (left < minAttempt) {
      if (failed !== undefined) throw failed.error
      throw new GenerationControlError('deadline_exceeded')
    }
    try {
      return await attempt(left, index, end)
    } catch (error) {
      if (index + 1 >= attempts || !isTransientFailure(error, maxRetryAfter)) throw error
      if (signal?.aborted) throw new GenerationControlError('canceled')
      const asked = (error as AIError).failure?.retryAfterMs
      const backoff = Math.min(maxDelay, base * 2 ** index)
      const delayMs = Math.ceil(asked ?? backoff / 2 + random() * (backoff / 2))
      if (end - now() - delayMs < minAttempt) throw error
      policy.onRetry?.({ attempt: index + 1, reason: failureReasonOf(error)!, delayMs })
      failed = { error }
      await waitFor(sleep, delayMs, signal, () => end - now(), error)
    }
  }
}

/**
 * The adapter with its `call` (and `callWithMetadata`) retried by callWithRetry, each call with a budget of its own. Each try
 * is the inner adapter's call (a host's meter around it counts every try), limited to the time left: by `deadlineMs` when the
 * adapter supports deadlines (the provider request is then aborted), and by withTimeout in any case. The request's `signal`
 * (with the policy's) is the cancel callWithRetry checks before every try and that ends the wait between tries. The request's
 * `deadlineMs` (with the policy's) bounds the whole operation with the budget, the earlier of them: no try after it, no wait
 * past it, every try's time ending by it. The wrapped adapter supports deadlines whatever the inner one does: an inner adapter
 * without them never sees deadlineMs, the loop and withTimeout keep it.
 */
export function withRetry(adapter: AIAdapter, policy: RetryPolicy): AIAdapter {
  // Each try's request: for an adapter with deadlines, the time left (which ends by the request's deadline) as its deadlineMs;
  // for one without, no deadlineMs at all (withRetry keeps it: the loop's end and withTimeout).
  const limited = (req: AIRequest, endMs: number): AIRequest => {
    if (adapter.supportsDeadline !== true) {
      if (req.deadlineMs === undefined) return req
      const { deadlineMs: _kept, ...rest } = req
      return rest
    }
    return { ...req, deadlineMs: req.deadlineMs === undefined ? endMs : Math.min(req.deadlineMs, endMs) }
  }
  // The request's cancel and the policy's own, either one ends the tries; the request's deadline and the policy's, the earlier
  // one with the budget bounds the whole operation.
  const policyFor = (req: AIRequest): RetryPolicy => {
    if (req.deadlineMs !== undefined && (!Number.isSafeInteger(req.deadlineMs) || req.deadlineMs < 0)) {
      throw new GenerationControlError('invalid_request', adapter.provider)
    }
    const signals = [policy.signal, req.signal].filter((signal): signal is AbortSignal => signal !== undefined)
    const deadlines = [policy.deadlineMs, req.deadlineMs].filter((deadline): deadline is number => deadline !== undefined)
    return {
      ...policy,
      ...(signals.length === 0 ? {} : { signal: signals.length === 1 ? signals[0] : AbortSignal.any(signals) }),
      ...(deadlines.length === 0 ? {} : { deadlineMs: Math.min(...deadlines) }),
    }
  }
  const run = <T>(req: AIRequest, once: (req: AIRequest) => Promise<T>): Promise<T> => {
    let bounded: RetryPolicy
    try { bounded = policyFor(req) } catch (error) { return Promise.reject(error) }
    return callWithRetry((timeoutMs, _index, endMs) => withTimeout(once(limited(req, endMs)), timeoutMs), bounded)
  }
  const callWithMetadata = adapter.callWithMetadata
  return {
    ...adapter,
    // The deadline is kept here for any adapter (see limited), so the wrapped adapter takes one.
    supportsDeadline: true,
    call: req => run(req, each => adapter.call(each)),
    ...(callWithMetadata === undefined
      ? {}
      : { callWithMetadata: (req: AIRequest) => run(req, each => callWithMetadata.call(adapter, each)) }),
  }
}
