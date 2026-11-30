import type { NeonServerlessTimeoutOptions } from './neon-timeout-options.js'

export type NeonOperationOptions = {
  signal: AbortSignal
  /** Remaining milliseconds from the caller's original monotonic operation budget. */
  remainingMs(): number
}
export class NeonOperationError extends Error {
  override readonly name = 'NeonOperationError'
  readonly code = 'NEON_OPERATION' as const
  constructor(readonly reason: 'invalid' | 'expired' | 'aborted' | 'closed') { super('NEON_OPERATION') }
}
export function isNeonOperationError(error: unknown): error is NeonOperationError {
  if (error === null || typeof error !== 'object') return false
  const value = error as Record<string, unknown>
  return value.name === 'NeonOperationError' && value.code === 'NEON_OPERATION'
    && value.message === value.code
    && (value.reason === 'invalid' || value.reason === 'expired'
      || value.reason === 'aborted' || value.reason === 'closed')
}

/** Internal clock/admission guard. Native settlement belongs exclusively to the owned lifecycle. */
export function createNeonOperation(options: NeonOperationOptions) {
  if (options === null || typeof options !== 'object') throw new NeonOperationError('invalid')
  const signal = options.signal
  const readRemaining = options.remainingMs
  if (typeof readRemaining !== 'function' || !signal
    || typeof signal.addEventListener !== 'function'
    || typeof signal.removeEventListener !== 'function'
    || typeof signal.aborted !== 'boolean') throw new NeonOperationError('invalid')
  const remaining = readRemaining.bind(options)
  let failure: NeonOperationError | undefined
  let disposed = false
  let deadline = Infinity
  let lastNow = performance.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  let terminate: (() => Promise<void>) | undefined
  let termination: Promise<void> | undefined
  const startTermination = (): void => {
    if (terminate === undefined || termination !== undefined) return
    try { termination = Promise.resolve(terminate()) }
    catch (error) { termination = Promise.reject(error) }
    // Retain the exact promise for explicit cleanup; observation prevents an unhandled rejection.
    void termination.catch(() => undefined)
  }
  const stop = (reason: NeonOperationError['reason']): NeonOperationError => {
    failure ??= new NeonOperationError(reason)
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    startTermination()
    return failure
  }
  const assertOpen = (): number => {
    if (disposed) throw new NeonOperationError('closed')
    if (failure !== undefined) throw failure
    if (signal.aborted) throw stop('aborted')
    let value: number
    try { value = remaining() } catch { throw stop('invalid') }
    const now = performance.now()
    if (!Number.isFinite(value) || value > 2_147_483_647
      || !Number.isFinite(now) || now < lastNow) throw stop('invalid')
    lastNow = now
    if (value <= 0) throw stop('expired')
    // A stale or increasing callback cannot extend the original deadline.
    deadline = Math.min(deadline, now + value)
    const available = Math.floor(deadline - now)
    if (available < 1) throw stop('expired')
    if (terminate !== undefined) {
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(arm, available)
    }
    return available
  }
  const aborted = (): void => { stop('aborted') }
  const arm = (): void => {
    if (disposed || failure !== undefined) return
    try {
      assertOpen()
    } catch { /* stop() retained the reason and initiated owned termination. */ }
  }
  // Validate before the factory allocates a pool or a transport.
  assertOpen()
  return {
    assertOpen,
    clamp(timeouts: NeonServerlessTimeoutOptions): NeonServerlessTimeoutOptions {
      const available = assertOpen()
      return {
        connectionTimeoutMillis: Math.min(timeouts.connectionTimeoutMillis ?? available, available),
        query_timeout: Math.min(timeouts.query_timeout ?? available, available),
        statement_timeout: Math.min(timeouts.statement_timeout ?? available, available),
      }
    },
    attach(ownedTerminate: () => Promise<void>): void {
      if (terminate !== undefined) throw new NeonOperationError('invalid')
      terminate = ownedTerminate
      signal.addEventListener('abort', aborted, { once: true })
      if (signal.aborted || failure !== undefined) {
        stop(signal.aborted ? 'aborted' : failure!.reason)
        return
      }
      arm()
    },
    dispose(): void {
      disposed = true
      if (timer !== undefined) clearTimeout(timer)
      signal.removeEventListener('abort', aborted)
    },
  }
}
