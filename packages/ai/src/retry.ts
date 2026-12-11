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
  /** Tries at most, the first included (default 3). */
  attempts?: number
  /** The first wait before a try again (ms, default 500); each next wait doubles it, with jitter. */
  baseDelayMs?: number
  /** The longest wait between tries (ms, default 4 000). */
  maxDelayMs?: number
  /** The longest wait the provider may ask for (`retryAfterMs`) that is still honoured (ms, default 5 000); a longer one is final. */
  maxRetryAfterMs?: number
  /** A try is not started with less time than this left (ms, default 1 000). */
  minAttemptMs?: number
  /** Called before each wait (no provider text: the reason and the wait). */
  onRetry?: (info: { attempt: number; reason: ProviderFailureReason; delayMs: number }) => void
  /** For tests: the clock, the wait and the jitter's random source. */
  now?: () => number
  sleep?: (ms: number) => Promise<void>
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

const defaultSleep = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms) })

/**
 * Runs `attempt` until it succeeds, fails for a reason that is not passing (isTransientFailure), or the tries or the budget
 * run out; then throws the last failure as it was. `attempt` gets the time it may take (what is left of the budget) and must
 * keep to it. The wait before try n+1 is the provider's `retryAfterMs` when it gave one, else `baseDelayMs`·2^(n-1) capped
 * at `maxDelayMs`, with equal jitter (half fixed, half random). No wait or try starts that the budget can't fit.
 */
export async function callWithRetry<T>(attempt: (timeoutMs: number, index: number) => Promise<T>, policy: RetryPolicy): Promise<T> {
  const now = policy.now ?? Date.now
  const sleep = policy.sleep ?? defaultSleep
  const random = policy.random ?? Math.random
  const attempts = Math.max(1, Math.floor(policy.attempts ?? 3))
  const base = policy.baseDelayMs ?? 500
  const maxDelay = policy.maxDelayMs ?? 4_000
  const maxRetryAfter = policy.maxRetryAfterMs ?? 5_000
  const minAttempt = policy.minAttemptMs ?? 1_000
  const end = now() + policy.budgetMs
  for (let index = 0; ; index++) {
    try {
      return await attempt(Math.max(1, end - now()), index)
    } catch (error) {
      if (index + 1 >= attempts || !isTransientFailure(error, maxRetryAfter)) throw error
      const asked = (error as AIError).failure?.retryAfterMs
      const backoff = Math.min(maxDelay, base * 2 ** index)
      const delayMs = Math.ceil(asked ?? backoff / 2 + random() * (backoff / 2))
      if (end - now() - delayMs < minAttempt) throw error
      policy.onRetry?.({ attempt: index + 1, reason: failureReasonOf(error)!, delayMs })
      await sleep(delayMs)
    }
  }
}

/**
 * The adapter with its `call` (and `callWithMetadata`) retried by callWithRetry, each call with a budget of its own. Each try
 * is the inner adapter's call (a host's meter around it counts every try), limited to the time left: by `deadlineMs` when the
 * adapter supports deadlines (the provider request is then aborted), and by withTimeout in any case.
 */
export function withRetry(adapter: AIAdapter, policy: RetryPolicy): AIAdapter {
  const now = policy.now ?? Date.now
  const limited = (req: AIRequest, timeoutMs: number): AIRequest => {
    if (adapter.supportsDeadline !== true) return req
    const deadlineMs = now() + timeoutMs
    return { ...req, deadlineMs: req.deadlineMs === undefined ? deadlineMs : Math.min(req.deadlineMs, deadlineMs) }
  }
  const callWithMetadata = adapter.callWithMetadata
  return {
    ...adapter,
    call: req => callWithRetry(timeoutMs => withTimeout(adapter.call(limited(req, timeoutMs)), timeoutMs), policy),
    ...(callWithMetadata === undefined
      ? {}
      : { callWithMetadata: (req: AIRequest) => callWithRetry(timeoutMs => withTimeout(callWithMetadata.call(adapter, limited(req, timeoutMs)), timeoutMs), policy) }),
  }
}
