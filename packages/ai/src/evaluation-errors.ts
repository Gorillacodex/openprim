import { AIError } from './index.js'

const messages = {
  invalid_request: 'Invalid evaluation request or configuration',
  unsupported_model: 'The selected model is not authorized for evaluation',
  unsupported_capability: 'The selected model cannot satisfy this evaluation',
  invalid_response: 'The evaluation response failed validation',
  model_mismatch: 'The evaluation response does not match the requested model',
  fallback_forbidden: 'The provider reported an unexpected evaluation fallback',
  auth: 'Evaluation authentication or authorization failed',
  quota: 'Evaluation capacity requires account attention',
  rate_limit: 'The evaluation provider reported a rate limit',
  http: 'The evaluation provider rejected the request',
  transient: 'The evaluation provider is temporarily unavailable',
  network: 'The evaluation transport failed',
  timeout: 'The evaluation deadline expired',
  aborted: 'The evaluation was cancelled',
} as const

export type EvaluationErrorCode = keyof typeof messages
export type EvaluationSubmission = 'not_sent' | 'possibly_sent' | 'responded'
export type EvaluationErrorContext = {
  provider?: string
  submission?: EvaluationSubmission
  httpStatus?: number
  retryAfterMs?: number
}

const retryableCodes = new Set<EvaluationErrorCode>(['rate_limit', 'transient', 'network', 'timeout'])

/** Safe context only: no provider messages, request bodies, credentials or causes. */
export class EvaluationError extends AIError {
  override readonly name = 'EvaluationError'
  readonly retryable: boolean
  readonly provider: string
  readonly submission: EvaluationSubmission
  readonly httpStatus: number | undefined
  readonly retryAfterMs: number | undefined

  constructor(readonly code: EvaluationErrorCode, context: EvaluationErrorContext = {}) {
    super(messages[code] ?? 'Evaluation failed')
    this.retryable = retryableCodes.has(code)
    this.provider = context.provider ?? 'evaluation'
    this.submission = context.submission ?? 'not_sent'
    this.httpStatus = context.httpStatus
    this.retryAfterMs = context.retryAfterMs
  }
}

/** Structural identity works across separately installed package copies. */
export function isEvaluationError(value: unknown): value is EvaluationError {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return v.name === 'EvaluationError'
    && typeof v.code === 'string' && Object.hasOwn(messages, v.code)
    && v.retryable === retryableCodes.has(v.code as EvaluationErrorCode)
    && typeof v.provider === 'string'
    && ['not_sent', 'possibly_sent', 'responded'].includes(v.submission as string)
    && (v.httpStatus === undefined || (Number.isInteger(v.httpStatus) && (v.httpStatus as number) >= 100 && (v.httpStatus as number) <= 599))
    && (v.retryAfterMs === undefined || (typeof v.retryAfterMs === 'number' && Number.isFinite(v.retryAfterMs) && v.retryAfterMs >= 0))
}
