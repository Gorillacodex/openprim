import type { AIEvaluationAdapter, EvaluationCapabilities } from './evaluation.js'

/** Provider-agnostic content block — normalized across adapters. */
export type AIContentBlock =
  | { type: 'text'; text: string }
  | {
      type: 'image'
      image: {
        mediaType: string
        data: string
      }
    }

export type AIMessage = {
  role: 'system' | 'user' | 'assistant'
  content: string | AIContentBlock[]
}

export type AIRequest = {
  model: string
  messages: AIMessage[]
  maxTokens?: number
  temperature?: number
  stop?: string | string[]
  stream?: boolean
  /** Opt-in JSON text; the host still validates its schema and meaning. */
  responseFormat?: 'json'
  /**
   * Optional idempotency key. Adapters SHOULD forward it to the provider's
   * idempotency header (e.g. `Idempotency-Key`) when the provider supports it,
   * to deduplicate retried calls after a timeout-driven fallback. Adapters that
   * do not support the header may ignore it.
   */
  idempotencyKey?: string
  /** Client-side cancellation; does not guarantee provider-side cancellation or billing release. */
  signal?: AbortSignal
  /** Absolute Unix epoch milliseconds; adapter must reject expired/late results. */
  deadlineMs?: number
}

/** Raw token usage only — cost/accounting is host-domain. */
export type AIUsage = {
  promptTokens: number
  completionTokens: number
}

export type AIResponse = {
  content: string
  model: string
  provider: string
  usage: AIUsage
  finishReason?: string
}

export type AIGenerationMetadata = {
  candidateCount: number
  selectedCandidateIndex: number | null
  finishReason: string | null
  promptBlockReason: string | null
  candidateBlocked: boolean | null
  candidateBlockMetadataStatus: 'absent' | 'reported' | 'malformed'
  providerModelVersion: string | null
  responseId: string | null
  usageStatus: 'reported' | 'unknown'
  /** Raw provider billing evidence; host pricing completeness is never inferred here. */
  billingUsage: {
    completeness: 'unknown'
    providerTokenCounts: Partial<Record<
      'promptTokens' | 'completionTokens' | 'thoughtsTokens' | 'totalTokens' | 'cachedContentTokens' | 'toolUsePromptTokens',
      number
    >>
    providerTokenDetails: Partial<Record<
      'prompt' | 'completion' | 'cachedContent' | 'toolUsePrompt',
      Array<{ modality: string | null; tokens: number | null }>
    >>
  }
}

/** Opt-in truthful generation result; model remains the configured selector. */
export type AIGenerationResponse = Omit<AIResponse, 'usage'> & {
  usage: AIUsage | null
  metadata: AIGenerationMetadata
}

/**
 * What a model answers with: text, images, audio (speech, music or a live audio session), something else (video, robot or UI
 * actions, embeddings, transcripts of speech, decisions), or unknown (no evidence either way). Its text-output capability is
 * known-yes for `'text'`, known-no for `'image'`, `'audio'` and `'other'`, and unknown for `'unknown'`.
 */
export type ModelOutput = 'text' | 'image' | 'audio' | 'other' | 'unknown'

/** A capability as an adapter knows it: known-yes, known-no, or unknown (no evidence either way). */
export type ModelCapability = 'yes' | 'no' | 'unknown'

export type ModelOption = {
  id: string
  label: string
  /** Missing metadata never authorizes evaluation. */
  capabilities?: { generate?: boolean; evaluate?: EvaluationCapabilities }
  /** What the model outputs, best effort (the Google adapter always sets it, `'unknown'` without evidence); absent: not classified. */
  output?: ModelOutput
  /** Whether the model accepts a system instruction, best effort (Google: `'no'` for Gemma, `'yes'` for Gemini text models, else `'unknown'`). */
  systemInstruction?: ModelCapability
}

/**
 * Filters for `listModels`: each field given keeps only the models whose field equals it. The strict match
 * `{ output: 'text', systemInstruction: 'yes' }` keeps only models known to output text and known to take a system instruction;
 * a model unknown on either count is excluded. No field: every model, as without options.
 */
export type ListModelsOptions = {
  output?: ModelOutput
  systemInstruction?: ModelCapability
}

export type AIAdapter = {
  provider: string
  call(req: AIRequest): Promise<AIResponse>
  callWithMetadata?(req: AIRequest): Promise<AIGenerationResponse>
  supportsCancellation?: boolean
  supportsDeadline?: boolean
  supportsJsonOutput?: boolean
  stream?(req: AIRequest): ReadableStream<string>
  listModels?(options?: ListModelsOptions): Promise<ModelOption[]>
  /**
   * Capability flag — true when this adapter maps image content blocks
   * (`AIContentBlock` image variant) to the provider's vision wire shape.
   * Optional (same family as `stream?`/`listModels?`); additive to the seam,
   * not a `usage`/cost change. Lets a consumer route image requests safely.
   */
  supportsImage?: boolean
}

/**
 * Why a provider call failed, in a closed set a host can turn into words for a person: the key is not valid, the key may not
 * use this API (not enabled, or restricted), billing (prepaid credits used up, billing off), a usage quota used up, too many
 * requests now, the model is not there, the reply was blocked by the safety filters, empty, cut at the output limit, not the
 * JSON asked for, or unreadable, no answer within the deadline, the provider unreachable or down, another refusal, or unknown.
 */
export type ProviderFailureReason =
  | 'key_invalid' | 'permission_denied' | 'billing' | 'quota' | 'rate_limit' | 'model_not_found'
  | 'blocked' | 'empty' | 'truncated' | 'invalid_json' | 'invalid_response'
  | 'timeout' | 'network' | 'unavailable' | 'bad_request' | 'unknown'

/**
 * What a provider said about a failure, safe to show a person: the reason, the HTTP status, the provider's status word (Google's
 * `error.status`, or a finish or block reason), its machine reason (Google's ErrorInfo `reason`) and its own message with
 * anything key-like removed (redactProviderMessage). Never the request, never the key. A field is absent when not known.
 */
export type ProviderFailure = {
  reason: ProviderFailureReason
  httpStatus?: number
  status?: string
  detailReason?: string
  providerMessage?: string
  /**
   * How long the provider asked to wait before trying again (ms): Google's RetryInfo `retryDelay`, else a Retry-After header.
   * Absent when it said nothing. A host's retry honours it only when it is short (callWithRetry, isTransientFailure).
   */
  retryAfterMs?: number
}

/** The most of a provider's message a failure carries. */
export const MAX_PROVIDER_MESSAGE_CHARS = 300

/**
 * A provider's message as a failure may carry it: one line, at most MAX_PROVIDER_MESSAGE_CHARS characters, with the key given
 * removed, and every Google-key-shaped token (`AIza…`), `key=` / `token=` value and long mixed-case token with digits replaced
 * by `[redacted]` (plain words, however long, stay).
 */
export function redactProviderMessage(message: string, apiKey?: string): string {
  let text = message
  if (apiKey !== undefined && apiKey.length > 0) text = text.split(apiKey).join('[redacted]')
  text = text
    .replace(/AIza[0-9A-Za-z_-]{8,}/g, '[redacted]')
    .replace(/\b((?:api[_-]?)?key|token|access_token|secret)=[^\s&"'<>]+/gi, '$1=[redacted]')
    .replace(/[A-Za-z0-9_-]{20,}/g, token => (/[0-9]/.test(token) && /[a-z]/.test(token) && /[A-Z]/.test(token) ? '[redacted]' : token))
    .replace(/\s+/g, ' ')
    .trim()
  return text.length > MAX_PROVIDER_MESSAGE_CHARS ? text.slice(0, MAX_PROVIDER_MESSAGE_CHARS - 1) + '…' : text
}

export abstract class AIError extends Error {
  abstract readonly retryable: boolean
  /** Why the call failed, when the adapter could tell (ProviderFailure); absent otherwise. */
  declare readonly failure?: ProviderFailure | undefined
}

export class RateLimitError extends AIError {
  override readonly name = 'RateLimitError'
  readonly retryable = true

  constructor(
    message: string,
    readonly provider?: string,
    readonly cause?: unknown,
    override readonly failure?: ProviderFailure,
  ) {
    super(message)
  }
}

export class TransientError extends AIError {
  override readonly name = 'TransientError'
  readonly retryable = true

  constructor(
    message: string,
    readonly provider?: string,
    readonly cause?: unknown,
    override readonly failure?: ProviderFailure,
  ) {
    super(message)
  }
}

export class QuotaExhaustedError extends AIError {
  override readonly name = 'QuotaExhaustedError'
  readonly retryable = true

  constructor(
    message: string,
    readonly provider?: string,
    readonly cause?: unknown,
    override readonly failure?: ProviderFailure,
  ) {
    super(message)
  }
}

export class AuthError extends AIError {
  override readonly name = 'AuthError'
  readonly retryable = false

  constructor(
    message: string,
    readonly provider?: string,
    readonly cause?: unknown,
    override readonly failure?: ProviderFailure,
  ) {
    super(message)
  }
}

export class FatalError extends AIError {
  override readonly name = 'FatalError'
  readonly retryable = false

  constructor(
    message: string,
    readonly provider?: string,
    readonly cause?: unknown,
    override readonly failure?: ProviderFailure,
  ) {
    super(message)
  }
}

export class GenerationControlError extends AIError {
  readonly retryable = false
  override readonly name = 'GenerationControlError'
  constructor(
    readonly code: 'unsupported_capability' | 'invalid_request' | 'canceled' | 'deadline_exceeded',
    readonly provider?: string,
  ) { super('Generation request control failed: ' + code) }
}

export function isGenerationControlError(value: unknown): value is GenerationControlError {
  if (!value || typeof value !== 'object') return false
  try {
    const error = value as Record<string, unknown>
    const code = error.code
    return error.name === 'GenerationControlError' && error.retryable === false &&
      typeof code === 'string' &&
      ['unsupported_capability', 'invalid_request', 'canceled', 'deadline_exceeded'].includes(code)
  } catch { return false }
}

/** Adapters must invoke admission before any client creation or provider I/O. */
export function assertGenerationCapabilities(
  adapter: Pick<AIAdapter, 'provider' | 'supportsCancellation' | 'supportsDeadline' | 'supportsJsonOutput' | 'callWithMetadata'>,
  req: AIRequest,
  options?: { requireMetadata?: boolean },
): void {
  if (req.responseFormat !== undefined && req.responseFormat !== 'json') {
    throw new GenerationControlError('invalid_request', adapter.provider)
  }
  if (req.responseFormat === 'json' && adapter.supportsJsonOutput !== true) {
    throw new GenerationControlError('unsupported_capability', adapter.provider)
  }
  if (options?.requireMetadata && typeof adapter.callWithMetadata !== 'function') {
    throw new GenerationControlError('unsupported_capability', adapter.provider)
  }
  if (req.signal !== undefined && (!(req.signal instanceof AbortSignal))) {
    throw new GenerationControlError('invalid_request', adapter.provider)
  }
  if (req.deadlineMs !== undefined && (!Number.isSafeInteger(req.deadlineMs) || req.deadlineMs < 0)) {
    throw new GenerationControlError('invalid_request', adapter.provider)
  }
  if ((req.signal !== undefined && adapter.supportsCancellation !== true) ||
      (req.deadlineMs !== undefined && adapter.supportsDeadline !== true)) {
    throw new GenerationControlError('unsupported_capability', adapter.provider)
  }
  if (req.signal?.aborted) throw new GenerationControlError('canceled', adapter.provider)
  if (req.deadlineMs !== undefined && req.deadlineMs <= Date.now()) {
    throw new GenerationControlError('deadline_exceeded', adapter.provider)
  }
}

export class GenerationResponseError extends AIError {
  readonly retryable = false
  override readonly name = 'GenerationResponseError'
  readonly code = 'invalid_response'
  /** Validation failed after a completed provider response, not a submission/cancellation proof. */
  readonly submissionStatus = 'response_received'
  /** Why the answer could not be used, when known: blocked, empty, truncated, invalid_json or invalid_response. */
  constructor(readonly provider?: string, override readonly failure?: ProviderFailure) { super('Invalid generation response') }
}

export function isGenerationResponseError(value: unknown): value is GenerationResponseError {
  if (!value || typeof value !== 'object') return false
  try {
    const error = value as Record<string, unknown>
    return error.name === 'GenerationResponseError' && error.retryable === false &&
      error.code === 'invalid_response' && error.submissionStatus === 'response_received'
  } catch { return false }
}

/**
 * A model list that is not complete: the provider still named a next page when the adapter's page cap was reached. Never a
 * partial list returned as success, so a host can't cache it as the whole catalog; keep the previous list and try later.
 */
export class ModelListTruncatedError extends AIError {
  readonly retryable = false
  override readonly name = 'ModelListTruncatedError'
  readonly code = 'model_list_truncated'
  constructor(
    /** Pages read before the cap stopped the listing. */
    readonly pagesRead: number,
    readonly provider?: string,
  ) { super('Model list truncated after ' + pagesRead + ' pages') }
}

export function isModelListTruncatedError(value: unknown): value is ModelListTruncatedError {
  if (!value || typeof value !== 'object') return false
  try {
    const error = value as Record<string, unknown>
    return error.name === 'ModelListTruncatedError' && error.retryable === false &&
      error.code === 'model_list_truncated' && typeof error.pagesRead === 'number'
  } catch { return false }
}

export class AllModelsFailedError extends FatalError {
  constructor(
    message: string,
    readonly lastError?: AIError,
  ) {
    super(message)
  }
}

export type AIProvider = 'anthropic' | 'openai-compat' | 'google' | 'workers-ai'

export type AIAdapterFactory = (creds: unknown) => AIAdapter

export type AIAdapterFactories = Partial<Record<AIProvider, AIAdapterFactory | undefined>>

export type AIEvaluationProvider = 'vercel-evaluation' | 'systemone-evaluation' | 'mock'
export type AIEvaluationAdapterFactory = (creds: unknown) => AIEvaluationAdapter
export type AIEvaluationAdapterFactories = Partial<Record<AIEvaluationProvider, AIEvaluationAdapterFactory | undefined>>
export type AIOperation = 'generate' | 'evaluate'

// One factory registry for both operations. Factories are not credential singletons.
const adapterFactories = new Map<string, AIAdapterFactory | AIEvaluationAdapterFactory>()

/** Import chosen protocol subpaths at host bootstrap; core never imports their wire code.
 * Keep the default generation overload last so existing Parameters/ReturnType consumers retain their contract. */
export function setAdapterFactories(factories: AIEvaluationAdapterFactories, operation: 'evaluate'): void
export function setAdapterFactories(factories: AIAdapterFactories, operation?: 'generate'): void
export function setAdapterFactories(factories: AIAdapterFactories | AIEvaluationAdapterFactories, operation: AIOperation = 'generate'): void {
  if (operation !== 'generate' && operation !== 'evaluate') throw new FatalError('Unsupported AI operation')
  const entries = Object.entries(factories)
  for (const [provider, factory] of entries) {
    if (factory !== undefined && typeof factory !== 'function') throw new FatalError('Invalid AI adapter factory', provider)
  }
  for (const [provider, factory] of entries) {
    const key = `${operation}:${provider}`
    if (factory === undefined) adapterFactories.delete(key)
    else adapterFactories.set(key, factory)
  }
}

export function getAdapter(provider: AIEvaluationProvider, creds: unknown, operation: 'evaluate'): AIEvaluationAdapter
export function getAdapter(provider: AIProvider, creds: unknown, operation?: 'generate'): AIAdapter
export function getAdapter(provider: AIProvider | AIEvaluationProvider, creds: unknown, operation: AIOperation = 'generate'): AIAdapter | AIEvaluationAdapter {
  if (operation !== 'generate' && operation !== 'evaluate') throw new FatalError('Unsupported AI operation')
  const factory = adapterFactories.get(`${operation}:${provider}`)
  if (!factory) {
    throw new FatalError(
      `No adapter factory registered for "${provider}" (${operation}). Import the protocol subpath and register its maker via setAdapterFactories.`,
      provider,
    )
  }
  const adapter = factory(creds)
  const method = operation === 'generate' ? 'call' : 'evaluate'
  if (!adapter || typeof adapter.provider !== 'string' || typeof (adapter as unknown as Record<string, unknown>)[method] !== 'function') {
    throw new FatalError('The registered adapter does not implement the requested operation', provider)
  }
  return adapter
}

export type FallbackChainEntry = {
  adapter: AIAdapter
  model?: string
}

export type ExecuteWithFallbackOpts = {
  timeoutMs?: number
  /**
   * When true, non-retryable AIErrors (AuthError, FatalError) from one provider
   * also fall through to the next provider in the chain instead of aborting.
   * Useful in multi-provider fallback scenarios where a misconfigured credential
   * for one provider should not block other healthy providers.
   * Default: false (non-retryable errors abort immediately — the safe default for single-provider use).
   */
  continueOnNonRetryable?: boolean
}

export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new TransientError(`Request timed out after ${ms}ms`, undefined, undefined, { reason: 'timeout' }))
    }, ms)
  })

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeoutId !== undefined) clearTimeout(timeoutId)
  })
}

function isRetryableError(err: unknown): err is AIError {
  return err instanceof AIError && err.retryable
}

const ALLOWED_USAGE_KEYS = new Set<string>(['promptTokens', 'completionTokens'])

/**
 * Runtime boundary guard — usage must carry token counts and NOTHING else.
 * Allowlist (not a denylist): the spec mandates `{ promptTokens, completionTokens }`
 * exactly, so any extra key — cost/price/credits, a novel currency name, or a nested
 * accounting object — is a host-domain leak and is rejected. Cost is host-domain.
 */
export function assertUsageBoundary(usage: AIUsage): void {
  const record = usage as AIUsage & Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (!ALLOWED_USAGE_KEYS.has(key)) {
      throw new FatalError(
        `AIResponse.usage must carry only promptTokens/completionTokens — found host-domain field "${key}"`,
      )
    }
  }
  if (typeof usage.promptTokens !== 'number' || typeof usage.completionTokens !== 'number') {
    throw new FatalError('AIResponse.usage requires promptTokens and completionTokens')
  }
  if (
    !Number.isFinite(usage.promptTokens) ||
    usage.promptTokens < 0 ||
    !Number.isFinite(usage.completionTokens) ||
    usage.completionTokens < 0
  ) {
    throw new FatalError(
      'AIResponse.usage token counts must be finite non-negative numbers',
    )
  }
}

export { callWithRetry, failureReasonOf, isTransientFailure, parseRetryAfter, withRetry, type RetryPolicy } from './retry.js'

export async function executeWithFallback(
  req: AIRequest,
  chain: FallbackChainEntry[],
  opts?: ExecuteWithFallbackOpts,
): Promise<AIResponse> {
  if (chain.length === 0) {
    throw new AllModelsFailedError('All models failed')
  }

  const timeoutMs = opts?.timeoutMs ?? 30_000
  let lastError: AIError | undefined

  for (const entry of chain) {
    const callReq =
      entry.model !== undefined && entry.model !== req.model
        ? { ...req, model: entry.model }
        : req

    try {
      assertGenerationCapabilities(entry.adapter, callReq)
      const response = await withTimeout(entry.adapter.call(callReq), timeoutMs)
      assertUsageBoundary(response.usage)
      return response
    } catch (err) {
      if (isRetryableError(err) || (opts?.continueOnNonRetryable === true && err instanceof AIError)) {
        lastError = err
        continue
      }
      throw err
    }
  }

  throw new AllModelsFailedError(
    `All models failed${lastError ? `: ${lastError.message}` : ''}`,
    lastError,
  )
}
