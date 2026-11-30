import type { AIUsage, ModelOption } from './index.js'
import { EvaluationError } from './evaluation-errors.js'
import { encodeEvaluationJson } from './evaluation-json.js'
export { EvaluationError, isEvaluationError } from './evaluation-errors.js'
export type { EvaluationErrorCode, EvaluationErrorContext, EvaluationSubmission } from './evaluation-errors.js'

export type EvaluationJson = null | boolean | number | string | readonly EvaluationJson[] | { readonly [key: string]: EvaluationJson }
export type EvaluationContent = string | readonly EvaluationJson[] | { readonly [key: string]: EvaluationJson }
export type EvaluationQuestion =
  | { readonly type: 'boolean'; readonly instructions: EvaluationContent; readonly criteria?: { readonly true: EvaluationContent; readonly false: EvaluationContent } }
  | { readonly type: 'choice'; readonly instructions: EvaluationContent; readonly criteria: Readonly<Record<string, EvaluationContent | null>> }
  | { readonly type: 'score'; readonly instructions: EvaluationContent; readonly criteria: readonly EvaluationContent[] }
export type EvaluationQuestions = Readonly<Record<string, EvaluationQuestion>>
export type EvaluationCapabilities = {
  readonly protocol: string
  readonly primitives: readonly EvaluationQuestion['type'][]
  readonly semantics: 'probability-distributions-v1'
  readonly maxQuestions?: number
  readonly maxChoiceOptions?: number
  readonly maxScoreLevels?: number
}
export type EvaluationAnswer =
  | { type: 'boolean'; probability: number }
  | { type: 'choice'; choice: string; probabilities: Readonly<Record<string, number>>; confidence: number | null }
  | { type: 'score'; score: number; probabilities: Readonly<Record<string, number>>; confidence: number | null }
export type EvaluationAnswerFor<T extends EvaluationQuestion> = T extends { type: 'boolean' }
  ? Extract<EvaluationAnswer, { type: 'boolean' }>
  : T extends { type: 'choice'; criteria: infer C }
    ? { type: 'choice'; choice: Extract<keyof C, string>; probabilities: Readonly<Record<Extract<keyof C, string>, number>>; confidence: number | null }
    : Extract<EvaluationAnswer, { type: 'score' }>
export type EvaluationAnswersFor<Q extends EvaluationQuestions> = { readonly [K in keyof Q]: EvaluationAnswerFor<Q[K]> }
export type AIEvaluationRequest<Q extends EvaluationQuestions = EvaluationQuestions> = {
  readonly model: string
  readonly state: EvaluationContent
  readonly questions: Q
  readonly timeoutMs: number
  readonly requestId?: string
  readonly signal?: AbortSignal
}
export type AIEvaluationResponse<Q extends EvaluationQuestions = EvaluationQuestions> = {
  model: string
  provider: string
  answers: EvaluationAnswersFor<Q>
  usage: AIUsage | null
  providerRequestId: string | null
}
export type AIEvaluationAdapter = {
  provider: string
  evaluate<const Q extends EvaluationQuestions>(request: AIEvaluationRequest<Q>): Promise<AIEvaluationResponse<Q>>
  listModels?(): Promise<ModelOption[]>
}
export type EvaluationLimits = Partial<{
  maxRequestBytes: number
  maxResponseBytes: number
  maxDepth: number
  maxNodes: number
  maxQuestions: number
  maxChoiceOptions: number
  maxScoreLevels: number
  tolerance: number
}>
export type ResolvedEvaluationLimits = Required<EvaluationLimits>
export type PreparedEvaluation<Q extends EvaluationQuestions> = {
  input: { model: string; state: EvaluationContent; questions: Q }
  body: string
  limits: ResolvedEvaluationLimits
}

const defaults: ResolvedEvaluationLimits = {
  maxRequestBytes: 1_048_576, maxResponseBytes: 1_048_576, maxDepth: 32, maxNodes: 20_000,
  maxQuestions: 128, maxChoiceOptions: 1_024, maxScoreLevels: 128, tolerance: 0.000001,
}
function fail(code: 'invalid_request' | 'invalid_response' | 'unsupported_model' | 'unsupported_capability' = 'invalid_request'): never {
  throw new EvaluationError(code)
}
const object = (value: unknown, code: 'invalid_request' | 'invalid_response' = 'invalid_request'): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return fail(code)
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== null && prototype !== Object.prototype) return fail(code)
  return value as Record<string, unknown>
}
const sameKeys = (v: object, keys: readonly string[]) => Object.keys(v).length === keys.length && keys.every(key => Object.hasOwn(v, key))
const content = (v: unknown) => typeof v === 'string' || (typeof v === 'object' && v !== null)
const policyContent = (v: unknown) => typeof v === 'string' ? v.trim().length > 0 : content(v) && Object.keys(v as object).length > 0
const positiveInteger = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0

/** Validates explicit resource limits; these are not provider quota or policy thresholds. */
export function resolveEvaluationLimits(overrides: EvaluationLimits = {}): ResolvedEvaluationLimits {
  object(overrides)
  const descriptors = Object.getOwnPropertyDescriptors(overrides)
  if (Reflect.ownKeys(overrides).some(key => typeof key !== 'string' || !Object.hasOwn(defaults, key))) fail()
  const result = { ...defaults }
  for (const [key, descriptor] of Object.entries(descriptors)) {
    if (!('value' in descriptor) || !descriptor.enumerable) fail()
    const value: unknown = descriptor.value
    if (key === 'tolerance') {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 0.01) fail()
    } else if (!positiveInteger(value)) fail()
    result[key as keyof ResolvedEvaluationLimits] = value as number
  }
  if (result.maxDepth > 128 || result.maxNodes > 1_000_000 || result.maxRequestBytes > 16_777_216 || result.maxResponseBytes > 16_777_216
    || result.maxQuestions > 4_096 || result.maxChoiceOptions > 4_096 || result.maxScoreLevels > 4_096) fail()
  return result
}

function questionsFor(raw: unknown, limits: ResolvedEvaluationLimits, caps?: EvaluationCapabilities): EvaluationQuestions {
  const questions = object(raw)
  const keys = Object.keys(questions)
  if (!keys.length || keys.length > limits.maxQuestions) fail()
  if (caps?.maxQuestions !== undefined && keys.length > caps.maxQuestions) fail('unsupported_capability')
  for (const key of keys) {
    if (!key.length || key.length > 160) fail()
    const q = object(questions[key])
    if (!Object.hasOwn(q, 'type') || !Object.hasOwn(q, 'instructions') || !policyContent(q.instructions) || !['boolean', 'choice', 'score'].includes(q.type as string)
      || Object.keys(q).some(k => !['type', 'instructions', 'criteria'].includes(k))) fail()
    if (caps && !caps.primitives.includes(q.type as EvaluationQuestion['type'])) fail('unsupported_capability')
    if (q.type === 'boolean') {
      if (q.criteria !== undefined) {
        const criteria = object(q.criteria)
        if (!sameKeys(criteria, ['true', 'false']) || !policyContent(criteria.true) || !policyContent(criteria.false)) fail()
      }
    } else if (q.type === 'choice') {
      const criteria = object(q.criteria)
      const options = Object.keys(criteria)
      if (!options.length || options.length > limits.maxChoiceOptions
        || options.some(k => !k.length || k.length > 160 || !(criteria[k] === null || content(criteria[k])))) fail()
      if (caps?.maxChoiceOptions !== undefined && options.length > caps.maxChoiceOptions) fail('unsupported_capability')
    } else {
      const criteria = q.criteria
      if (!Array.isArray(criteria) || criteria.length < 2 || criteria.length > limits.maxScoreLevels || !criteria.every(policyContent)) fail()
      if (caps?.maxScoreLevels !== undefined && criteria.length > caps.maxScoreLevels) fail('unsupported_capability')
    }
  }
  return questions as EvaluationQuestions
}

/** Validate and detach a policy pack without inventing a model or requesting inference. */
export function prepareEvaluationQuestions<const Q extends EvaluationQuestions>(
  questions: Q, overrides: EvaluationLimits = {},
): Q {
  const limits = resolveEvaluationLimits(overrides)
  const snapshot = JSON.parse(encodeEvaluationJson(questions, { ...limits, maxBytes: limits.maxRequestBytes }))
  return questionsFor(snapshot, limits) as Q
}

/** Validate model admission and snapshot the complete input before any asynchronous work. */
export function prepareEvaluationRequest<const Q extends EvaluationQuestions>(
  request: AIEvaluationRequest<Q>, model: ModelOption, overrides: EvaluationLimits = {},
): PreparedEvaluation<Q> {
  const limits = resolveEvaluationLimits(overrides)
  object(request)
  const descriptors = Object.getOwnPropertyDescriptors(request)
  if (!['model', 'state', 'questions', 'timeoutMs'].every(key => Object.hasOwn(request, key))
    || Reflect.ownKeys(request).some(key => typeof key !== 'string' || !['model', 'state', 'questions', 'timeoutMs', 'requestId', 'signal'].includes(key))
    || Object.values(descriptors).some(d => !('value' in d) || !d.enumerable)) fail()
  if (typeof request.model !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9/._:-]{0,255}$/.test(request.model)
    || !positiveInteger(request.timeoutMs) || request.timeoutMs > 2_147_483_647
    || (request.requestId !== undefined && (typeof request.requestId !== 'string' || !/^[A-Za-z0-9._:-]{1,200}$/.test(request.requestId)))
    || (request.signal !== undefined && (typeof request.signal?.aborted !== 'boolean' || typeof request.signal.addEventListener !== 'function' || typeof request.signal.removeEventListener !== 'function'))) fail()
  const body = encodeEvaluationJson({ model: request.model, state: request.state, questions: request.questions }, { ...limits, maxBytes: limits.maxRequestBytes })
  const input = JSON.parse(body) as PreparedEvaluation<Q>['input']
  if (!content(input.state)) fail()
  const descriptor = object(JSON.parse(encodeEvaluationJson(model, { ...limits, maxBytes: limits.maxRequestBytes }))) as unknown as ModelOption
  if (descriptor.id !== input.model) fail('unsupported_model')
  const caps = descriptor.capabilities?.evaluate
  if (!caps || caps.semantics !== 'probability-distributions-v1' || typeof caps.protocol !== 'string' || !caps.protocol.length
    || !Array.isArray(caps.primitives) || !caps.primitives.length || new Set(caps.primitives).size !== caps.primitives.length
    || caps.primitives.some(p => !['boolean', 'choice', 'score'].includes(p))
    || ['maxQuestions', 'maxChoiceOptions', 'maxScoreLevels'].some(key => Object.hasOwn(caps, key) && !positiveInteger(caps[key as 'maxQuestions' | 'maxChoiceOptions' | 'maxScoreLevels']))) fail('unsupported_capability')
  questionsFor(input.questions, limits, caps)
  return { input, body, limits }
}

/** Normalize an untrusted answer map without inventing missing distributions or confidence. */
export function validateEvaluationAnswers<const Q extends EvaluationQuestions>(questions: Q, raw: unknown, overrides: EvaluationLimits = {}): EvaluationAnswersFor<Q> {
  const limits = resolveEvaluationLimits(overrides)
  const bounds = { ...limits, maxBytes: limits.maxResponseBytes }
  const q = questionsFor(JSON.parse(encodeEvaluationJson(questions, { ...limits, maxBytes: limits.maxRequestBytes })), limits)
  const answers = object(JSON.parse(encodeEvaluationJson(raw, bounds, 'invalid_response')), 'invalid_response')
  if (!sameKeys(answers, Object.keys(q))) fail('invalid_response')
  const probability = (v: unknown): number => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) return fail('invalid_response')
    return v
  }
  const entries = Object.entries(q).map(([key, question]): [string, EvaluationAnswer] => {
    const answer = object(answers[key], 'invalid_response')
    if (answer.type !== question.type) fail('invalid_response')
    if (question.type === 'boolean') return [key, { type: 'boolean', probability: probability(answer.probability) }]
    const keys = question.type === 'choice' ? Object.keys(question.criteria) : question.criteria.map((_, i) => String(i))
    const distribution = object(answer.probabilities, 'invalid_response')
    if (!sameKeys(distribution, keys)) fail('invalid_response')
    const probabilities = Object.fromEntries(keys.map(k => [k, probability(distribution[k])]))
    const sum = Object.values(probabilities).reduce((a, b) => a + b, 0)
    if (Math.abs(sum - 1) > limits.tolerance) fail('invalid_response')
    const confidence = answer.confidence === undefined || answer.confidence === null ? null : probability(answer.confidence)
    if (question.type === 'choice') {
      if (typeof answer.choice !== 'string' || !Object.hasOwn(probabilities, answer.choice)
        || Object.values(probabilities).reduce((maximum, value) => Math.max(maximum, value), 0) - probabilities[answer.choice]! > limits.tolerance) fail('invalid_response')
      return [key, { type: 'choice', choice: answer.choice as string, probabilities, confidence }]
    }
    const expected = keys.reduce((total, k) => total + Number(k) * probabilities[k]!, 0)
    if (typeof answer.score !== 'number' || !Number.isFinite(answer.score) || answer.score < 0 || answer.score > keys.length - 1
      || Math.abs(answer.score - expected) > limits.tolerance) fail('invalid_response')
    return [key, { type: 'score', score: answer.score as number, probabilities, confidence }]
  })
  return Object.fromEntries(entries) as EvaluationAnswersFor<Q>
}
