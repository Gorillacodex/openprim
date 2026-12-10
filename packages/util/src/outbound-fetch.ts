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
  /** The caller's cancellation. */
  signal?: AbortSignal | null
  /** A deadline for the request (not the body read), in milliseconds. */
  timeoutMs?: number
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
  const timeoutMs = options.timeoutMs
  if (timeoutMs !== undefined && (!Number.isFinite(timeoutMs) || timeoutMs <= 0)) throw new RangeError('timeoutMs must be a positive number')
  const caller = options.signal ?? undefined
  const deadline = timeoutMs === undefined ? undefined : AbortSignal.timeout(timeoutMs)
  const signal = caller && deadline ? AbortSignal.any([caller, deadline]) : (caller ?? deadline)
  const { redirect: _redirect, signal: _signal, ...rest } = init as RequestInit
  let response: Response
  try {
    if (caller?.aborted) throw new OutboundFetchError('canceled')
    response = await transport(input, { ...rest, redirect: 'manual', ...(signal ? { signal } : {}) })
  } catch (error) {
    if (isOutboundFetchError(error)) throw error
    if (caller?.aborted) throw new OutboundFetchError('canceled', { cause: error })
    if (deadline?.aborted) throw new OutboundFetchError('deadline', { cause: error })
    throw new OutboundFetchError('network', { cause: error })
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
}

/**
 * Reads a whole body up to `maxBytes`. A declared Content-Length over the cap, or more bytes streamed than the cap, cancels
 * the body and rejects with OutboundFetchError('too_large'); a missing body reads as zero bytes.
 */
export async function readBoundedBytes(response: Response, options: BoundedReadOptions = {}): Promise<Uint8Array> {
  const maxBytes = options.maxBytes ?? OUTBOUND_MAX_BYTES
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new RangeError('maxBytes must be a non-negative integer')
  const signal = options.signal ?? undefined
  const length = response.headers.get('content-length')
  if (length !== null && /^\d+$/.test(length) && Number(length) > maxBytes) {
    cancelBody(response)
    throw new OutboundFetchError('too_large')
  }
  if (response.body === null) return new Uint8Array(0)
  const reader = response.body.getReader()
  const cancel = () => { void reader.cancel().catch(() => undefined) }
  signal?.addEventListener('abort', cancel, { once: true })
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    if (signal?.aborted) { cancel(); throw new OutboundFetchError('canceled') }
    while (true) {
      const { done, value } = await reader.read()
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
    signal?.removeEventListener('abort', cancel)
    reader.releaseLock()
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
