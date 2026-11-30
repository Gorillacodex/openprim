import { EvaluationError, type ResolvedEvaluationLimits } from './evaluation.js'
import { parseEvaluationJson } from './evaluation-json.js'

export function evaluationRetryAfter(response: Response): number | undefined {
  const raw = response.headers.get('retry-after')
  if (!raw) return undefined
  const delay = /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) * 1_000 : Date.parse(raw) - Date.now()
  return Number.isFinite(delay) && delay >= 0 && delay <= 2_147_483_647 ? Math.ceil(delay) : undefined
}

export async function readEvaluationResponse(response: Response, limits: ResolvedEvaluationLimits, signal: AbortSignal): Promise<unknown> {
  const declared = response.headers.get('content-length')
  if (declared && Number(declared) > limits.maxResponseBytes) {
    void response.body?.cancel().catch(() => undefined)
    throw new EvaluationError('invalid_response')
  }
  if (!response.body) throw new EvaluationError('invalid_response')
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const cancel = () => { void reader.cancel().catch(() => undefined) }
  signal.addEventListener('abort', cancel, { once: true })
  let bytes = 0
  let text = ''
  let complete = false
  try {
    for (;;) {
      signal.throwIfAborted()
      const chunk = await reader.read()
      signal.throwIfAborted()
      if (chunk.done) { complete = true; break }
      bytes += chunk.value.byteLength
      if (bytes > limits.maxResponseBytes) throw new EvaluationError('invalid_response')
      try { text += decoder.decode(chunk.value, { stream: true }) }
      catch { throw new EvaluationError('invalid_response') }
    }
    try { text += decoder.decode() }
    catch { throw new EvaluationError('invalid_response') }
    return parseEvaluationJson(text, { ...limits, maxBytes: limits.maxResponseBytes })
  } finally {
    signal.removeEventListener('abort', cancel)
    if (!complete) cancel()
    reader.releaseLock()
  }
}

