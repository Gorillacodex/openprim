import { EvaluationError, isEvaluationError, type EvaluationErrorContext } from './evaluation-errors.js'

export type EvaluationAttempt = EvaluationErrorContext & { submission: 'not_sent' | 'possibly_sent' | 'responded' }

/** One bounded attempt. Aborts I/O, and also bounds non-cooperative injected transports. */
export async function runEvaluationAttempt<T>(
  control: { timeoutMs: number; signal?: AbortSignal }, provider: string,
  execute: (signal: AbortSignal, attempt: EvaluationAttempt) => Promise<T>,
): Promise<T> {
  const { signal: callerSignal, timeoutMs } = control
  const started = performance.now()
  const attempt: EvaluationAttempt = { provider, submission: 'not_sent' }
  if (callerSignal?.aborted) throw new EvaluationError('aborted', attempt)
  const controller = new AbortController()
  let interrupted: EvaluationError | undefined
  let rejectInterrupt!: (error: EvaluationError) => void
  const interruption = new Promise<never>((_, reject) => { rejectInterrupt = reject })
  const interrupt = (code: 'timeout' | 'aborted'): EvaluationError => {
    if (interrupted) return interrupted
    interrupted = new EvaluationError(code, attempt)
    controller.abort(interrupted)
    rejectInterrupt(interrupted)
    return interrupted
  }
  const onAbort = () => { interrupt('aborted') }
  callerSignal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => interrupt('timeout'), timeoutMs)
  try {
    if (callerSignal?.aborted) onAbort()
    const execution = Promise.resolve().then(() => {
      if (interrupted) throw interrupted
      return execute(controller.signal, attempt)
    })
    const result = await Promise.race([execution, interruption])
    if (performance.now() - started >= timeoutMs) throw interrupt('timeout')
    return result
  } catch (error) {
    if (interrupted) throw interrupted
    if (isEvaluationError(error)) {
      throw new EvaluationError(error.code, {
        ...attempt,
        ...(error.httpStatus !== undefined ? { httpStatus: error.httpStatus } : {}),
        ...(error.retryAfterMs !== undefined ? { retryAfterMs: error.retryAfterMs } : {}),
      })
    }
    throw new EvaluationError('network', attempt)
  } finally {
    clearTimeout(timer)
    callerSignal?.removeEventListener('abort', onAbort)
    controller.abort()
  }
}
