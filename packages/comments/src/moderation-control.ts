import { CommentModerationError } from './errors.js'

export const CLASSIFY_TIMEOUT_MS = 10_000
export type CommentModerationControl = { signal: AbortSignal; timeoutMs: number }

/** Internal provider-free deadline boundary, shared by generic and decision moderation. */
export async function runModeration<T>(
  timeoutMs: number, signal: AbortSignal | undefined,
  execute: (control: CommentModerationControl) => T | PromiseLike<T>,
): Promise<T> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647) {
    throw new CommentModerationError('invalid classification deadline')
  }
  if (signal !== undefined && (typeof signal?.aborted !== 'boolean'
    || typeof signal.addEventListener !== 'function' || typeof signal.removeEventListener !== 'function')) {
    throw new CommentModerationError('invalid classification cancellation')
  }
  if (signal?.aborted) throw new CommentModerationError('classification cancelled')
  const started = performance.now()
  const controller = new AbortController()
  let interrupted: CommentModerationError | undefined
  let rejectInterrupt!: (error: CommentModerationError) => void
  const interruption = new Promise<never>((_, reject) => { rejectInterrupt = reject })
  const interrupt = (detail: string): CommentModerationError => {
    if (interrupted) return interrupted
    interrupted = new CommentModerationError(detail)
    controller.abort(interrupted)
    rejectInterrupt(interrupted)
    return interrupted
  }
  const onAbort = () => { interrupt('classification cancelled') }
  signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => interrupt('classification timed out'), timeoutMs)
  try {
    if (signal?.aborted) onAbort()
    const operation = Promise.resolve().then(() => {
      if (interrupted) throw interrupted
      return execute({ signal: controller.signal, timeoutMs })
    })
    const value = await Promise.race([operation, interruption])
    if (interrupted) throw interrupted
    if (performance.now() - started >= timeoutMs) throw interrupt('classification timed out')
    return value
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
    controller.abort()
  }
}
