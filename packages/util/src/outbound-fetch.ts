/**
 * Outbound HTTP for server code that runs on Cloudflare Workers (workerd) and on Node: one request, no redirect followed, an
 * optional deadline, and bounded body readers.
 *
 * Workers' fetch accepts only `redirect: 'follow'` or `'manual'`; `'error'` throws a TypeError before any request is sent.
 * So every request goes out with `redirect: 'manual'` and a redirect answer (any 3xx status, or an opaque redirect where the
 * runtime gives one) becomes `OutboundFetchError('redirect')` after its body is cancelled. Nothing follows the Location, so
 * the request's credentials (API keys, bearer tokens) never reach a redirect target.
 */

/** Why an outbound request failed before a usable answer: a redirect, the network, the deadline, the caller, or a body over the cap. */
export type OutboundFetchErrorCode = 'redirect' | 'network' | 'deadline' | 'canceled' | 'too_large'

/** The default cap of a bounded body read: 16 MiB. */
export const OUTBOUND_MAX_BYTES = 16 * 1024 * 1024

/**
 * A typed outbound failure. Its message is fixed per code and never carries the URL, headers, body or the cause's text.
 * `retryable` is true for network failures and the deadline, false for a redirect, a cancellation or an oversized body.
 * `status` is the redirect answer's status (0 for an opaque redirect); `cause` is the transport's own error, when there was one.
 */
export class OutboundFetchError extends Error {
  override readonly name = 'OutboundFetchError'
  readonly code: OutboundFetchErrorCode
  readonly retryable: boolean
  readonly status: number | undefined
  constructor(code: OutboundFetchErrorCode, options: { status?: number; cause?: unknown } = {}) {
    // The transport's own error stays reachable as the (non-enumerable) cause, for callers that keep their old rethrow.
    super(MESSAGES[code], options.cause === undefined ? undefined : { cause: options.cause })
    this.code = code
    this.retryable = code === 'network' || code === 'deadline'
    this.status = options.status
  }
}

const MESSAGES: Readonly<Record<OutboundFetchErrorCode, string>> = {
  redirect: 'outbound request was redirected',
  network: 'outbound request failed',
  deadline: 'outbound request deadline exceeded',
  canceled: 'outbound request canceled',
  too_large: 'outbound response exceeds its size limit',
}

const CODES = new Set<unknown>(Object.keys(MESSAGES))

/** Structural guard: true for an OutboundFetchError from any copy of this module (a bundled copy has its own class). */
export function isOutboundFetchError(value: unknown): value is OutboundFetchError {
  return value instanceof OutboundFetchError || (typeof value === 'object' && value !== null &&
    (value as { name?: unknown }).name === 'OutboundFetchError' && CODES.has((value as { code?: unknown }).code))
}

/** A request's init without the two fields this module owns. */
export type OutboundRequestInit = Omit<RequestInit, 'redirect' | 'signal'>

export interface OutboundFetchOptions {
  /** The transport; `globalThis.fetch` (read at call time) when omitted. */
  fetch?: typeof fetch
  /** The caller's cancellation; it also cancels a body still being read. */
  signal?: AbortSignal | null
  /**
   * A deadline for the request, in milliseconds (any positive finite number, rounded up to a whole millisecond). It ends when
   * the response arrives: it never cuts off a body being read. Bound the body read with readBoundedBytes' own `timeoutMs`
   * (remainingMs gives what is left of a budget).
   */
  timeoutMs?: number
}

/** A positive finite number of milliseconds, rounded up to a whole millisecond; anything else is a RangeError. */
function wholeMs(value: number, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new RangeError(name + ' must be a positive finite number')
  return Math.ceil(value)
}

/**
 * What is left of a budget of `budgetMs` started at `startedAt` (Date.now()), at least 1 ms, so a call site can give the body
 * read the remainder of the request's budget.
 */
export function remainingMs(startedAt: number, budgetMs: number, now: number = Date.now()): number {
  return Math.max(1, Math.ceil(budgetMs - (now - startedAt)))
}

/** True when a response is a redirect answer: an opaque redirect, or any 3xx status. */
export function isRedirectResponse(response: Response): boolean {
  return response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)
}

function cancelBody(response: Response): void {
  // Best-effort: the typed failure is what the caller acts on.
  void response.body?.cancel().catch(() => undefined)
}

/**
 * Sends one request with `redirect: 'manual'`; resolves the response when it is not a redirect (any other status, the
 * caller judges it). Rejects with OutboundFetchError: `redirect` for a 3xx or opaque redirect (body cancelled, Location not
 * followed), `deadline` when `timeoutMs` passed, `canceled` when the caller's signal aborted, `network` for any other
 * transport failure. The init's own `redirect` and `signal` are never used.
 */
export async function outboundFetch(input: string | URL | Request, init: OutboundRequestInit = {}, options: OutboundFetchOptions = {}): Promise<Response> {
  const transport = options.fetch ?? globalThis.fetch
  if (typeof transport !== 'function') throw new OutboundFetchError('network')
  const timeoutMs = options.timeoutMs === undefined ? undefined : wholeMs(options.timeoutMs, 'timeoutMs')
  const caller = options.signal ?? undefined
  // The request's deadline is a timer of its own, cleared when the response arrives, so it never aborts the body afterwards.
  const deadline = timeoutMs === undefined ? undefined : new AbortController()
  const signal = caller && deadline ? AbortSignal.any([caller, deadline.signal]) : (caller ?? deadline?.signal)
  const { redirect: _redirect, signal: _signal, ...rest } = init as RequestInit
  let timer: ReturnType<typeof setTimeout> | undefined
  let response: Response
  try {
    if (caller?.aborted) throw new OutboundFetchError('canceled')
    if (deadline) timer = setTimeout(() => deadline.abort(new OutboundFetchError('deadline')), timeoutMs)
    response = await transport(input, { ...rest, redirect: 'manual', ...(signal ? { signal } : {}) })
  } catch (error) {
    if (isOutboundFetchError(error)) throw error
    if (caller?.aborted) throw new OutboundFetchError('canceled', { cause: error })
    if (deadline?.signal.aborted) throw new OutboundFetchError('deadline', { cause: error })
    throw new OutboundFetchError('network', { cause: error })
  } finally {
    clearTimeout(timer)
  }
  if (isRedirectResponse(response)) {
    cancelBody(response)
    throw new OutboundFetchError('redirect', { status: response.status })
  }
  return response
}

export interface BoundedReadOptions {
  /** The most bytes read; OUTBOUND_MAX_BYTES (16 MiB) when omitted. */
  maxBytes?: number
  /** Cancels the read: the body is cancelled and the read rejects with OutboundFetchError('canceled'). */
  signal?: AbortSignal | null
  /**
   * A deadline for the whole read, in milliseconds (any positive finite number, rounded up): past it the body is cancelled and
   * the read rejects with OutboundFetchError('deadline'). A call site passes what is left of its budget (remainingMs).
   */
  timeoutMs?: number
}

/**
 * Reads a whole body up to `maxBytes`, within `timeoutMs` when given. A declared Content-Length over the cap, or more bytes
 * streamed than the cap, cancels the body and rejects with OutboundFetchError('too_large'); the deadline cancels it and
 * rejects with 'deadline'; a missing body reads as zero bytes.
 */
export async function readBoundedBytes(response: Response, options: BoundedReadOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  const maxBytes = options.maxBytes ?? OUTBOUND_MAX_BYTES
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new RangeError('maxBytes must be a non-negative integer')
  const signal = options.signal ?? undefined
  const length = response.headers.get('content-length')
  if (length !== null && /^\d+$/.test(length) && Number(length) > maxBytes) {
    cancelBody(response)
    throw new OutboundFetchError('too_large')
  }
  const timeoutMs = options.timeoutMs === undefined ? undefined : wholeMs(options.timeoutMs, 'timeoutMs')
  if (response.body === null) return new Uint8Array(0)
  const reader = response.body.getReader()
  const cancel = () => { void reader.cancel().catch(() => undefined) }
  signal?.addEventListener('abort', cancel, { once: true })
  let expired = false
  let timer: ReturnType<typeof setTimeout> | undefined
  // A source that ignores cancel never settles its pending read: the race ends the wait anyway.
  const deadline = new Promise<never>((_, reject) => {
    if (timeoutMs !== undefined) timer = setTimeout(() => { expired = true; cancel(); reject(new OutboundFetchError('deadline')) }, timeoutMs)
  })
  deadline.catch(() => undefined)
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    if (signal?.aborted) { cancel(); throw new OutboundFetchError('canceled') }
    while (true) {
      const { done, value } = await Promise.race([reader.read(), deadline])
      if (expired) throw new OutboundFetchError('deadline')
      if (signal?.aborted) { cancel(); throw new OutboundFetchError('canceled') }
      if (done) break
      size += value.byteLength
      if (size > maxBytes) {
        cancel()
        throw new OutboundFetchError('too_large')
      }
      chunks.push(value)
    }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
    // A read left pending by the deadline race: releasing may throw where the runtime predates releasing with a pending read.
    try { reader.releaseLock() } catch { /* the stream is cancelled; the lock goes with it */ }
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

/** Reads a whole body as strict UTF-8 text up to `maxBytes` (readBoundedBytes); invalid UTF-8 rejects with a TypeError. */
export async function readBoundedText(response: Response, options: BoundedReadOptions = {}): Promise<string> {
  return new TextDecoder('utf-8', { fatal: true }).decode(await readBoundedBytes(response, options))
}
