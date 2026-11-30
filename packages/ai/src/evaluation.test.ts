import { describe, expect, expectTypeOf, it } from 'vitest'
import type { ModelOption } from './index.js'
import {
  EvaluationError, isEvaluationError, prepareEvaluationRequest, resolveEvaluationLimits, validateEvaluationAnswers,
  type AIEvaluationRequest, type EvaluationQuestions,
} from './evaluation.js'
import { encodeEvaluationJson, parseEvaluationJson } from './evaluation-json.js'

const questions = {
  relevant: { type: 'boolean', instructions: 'Is the supplied record relevant?' },
  route: { type: 'choice', instructions: 'Choose a route.', criteria: { review: 'Needs review', archive: 'Archive' } },
  quality: { type: 'score', instructions: 'Rate the evidence.', criteria: ['none', 'partial', 'complete'] },
} as const satisfies EvaluationQuestions
const model: ModelOption = {
  id: 'fixture/evaluator-a', label: 'Synthetic evaluator',
  capabilities: { evaluate: { protocol: 'fixture', primitives: ['boolean', 'choice', 'score'], semantics: 'probability-distributions-v1' } },
}
const request = () => ({ model: model.id, state: { evidence: 'Supplied text' }, questions, timeoutMs: 1_000 })
const answers = () => ({
  relevant: { type: 'boolean', probability: 0.73 },
  route: { type: 'choice', choice: 'review', probabilities: { review: 0.8, archive: 0.2 } },
  quality: { type: 'score', score: 1.6, probabilities: { '0': 0.1, '1': 0.2, '2': 0.7 } },
})
const prepareChanged = (changes: Record<string, unknown>) => prepareEvaluationRequest({ ...request(), ...changes } as AIEvaluationRequest<typeof questions>, model)

function errorCode(fn: () => unknown, code: string) {
  try { fn(); throw new Error('Expected validation to fail') }
  catch (error) { expect(isEvaluationError(error)).toBe(true); expect(error).toHaveProperty('code', code) }
}

describe('evaluation request contract', () => {
  it('snapshots stable JSON and excludes control-plane fields', () => {
    const req = request()
    const prepared = prepareEvaluationRequest(req, model)
    req.state.evidence = 'Changed after preparation'
    expect(prepared.input.state).toEqual({ evidence: 'Supplied text' })
    expect(JSON.parse(prepared.body)).toEqual(prepared.input)
    expect(prepared.body).not.toContain('timeoutMs')
    const reordered = { ...request(), state: { z: 2, a: 1 } }
    const otherOrder = { ...request(), state: { a: 1, z: 2 } }
    expect(prepareEvaluationRequest(reordered, model).body).toBe(prepareEvaluationRequest(otherOrder, model).body)
  })

  it('requires explicit model and probabilistic capabilities', () => {
    errorCode(() => prepareEvaluationRequest(request(), { ...model, id: 'other' }), 'unsupported_model')
    errorCode(() => prepareEvaluationRequest(request(), { id: model.id, label: 'No capabilities' }), 'unsupported_capability')
    const booleanOnly: ModelOption = { ...model, capabilities: { evaluate: { ...model.capabilities!.evaluate!, primitives: ['boolean'] } } }
    errorCode(() => prepareEvaluationRequest(request(), booleanOnly), 'unsupported_capability')
    expect(prepareEvaluationRequest({ ...request(), questions: { relevant: questions.relevant } }, booleanOnly).input.model).toBe(model.id)
  })

  it('applies selected-model limits separately from generic resource limits', () => {
    for (const cap of [{ maxQuestions: 1 }, { maxChoiceOptions: 1 }, { maxScoreLevels: 2 }]) {
      const restricted = { ...model, capabilities: { evaluate: { ...model.capabilities!.evaluate!, ...cap } } }
      errorCode(() => prepareEvaluationRequest(request(), restricted), 'unsupported_capability')
    }
    errorCode(() => prepareEvaluationRequest(request(), model, { maxRequestBytes: 50 }), 'invalid_request')
    errorCode(() => prepareEvaluationRequest(request(), model, { maxNodes: 2 }), 'invalid_request')
    errorCode(() => prepareEvaluationRequest(request(), model, { maxDepth: 1 }), 'invalid_request')
  })

  it.each([undefined, NaN, Infinity, 1n, new Date(), () => 'text', Symbol('x')])('rejects non-JSON state %s', state => {
    errorCode(() => prepareChanged({ state }), 'invalid_request')
  })

  it('rejects cycles, sparse arrays, getters and toJSON without invoking them', () => {
    const cycle: Record<string, unknown> = {}; cycle.self = cycle
    let invoked = false
    const getter = Object.defineProperty({}, 'text', { enumerable: true, get() { invoked = true; return 'unsafe' } })
    const custom = { toJSON() { invoked = true; return 'unsafe' } }
    for (const state of [cycle, [,'hole'], getter, custom, { missing: undefined }]) {
      errorCode(() => prepareChanged({ state }), 'invalid_request')
    }
    expect(invoked).toBe(false)
    errorCode(() => prepareChanged({ providerOptions: { gateway: { models: ['a-fallback'] } } }), 'invalid_request')
  })

  it.each([0, -1, NaN, Infinity, 1.5, 2_147_483_648])('rejects invalid timeout %s', timeoutMs => {
    errorCode(() => prepareChanged({ timeoutMs }), 'invalid_request')
  })

  it('rejects malformed question schemas without inferring missing instructions or criteria', () => {
    for (const invalid of [
      {}, { one: { type: 'noul', instructions: 'Native is not generic' } },
      { one: { type: 'boolean' } }, { one: { type: 'boolean', instructions: 'Q', criteria: { true: 'yes' } } },
      { one: { type: 'score', instructions: 'Q', criteria: ['one'] } },
      { one: { type: 'choice', instructions: 'Q', criteria: {} } },
      { one: { type: 'boolean', instructions: 'Q', temperature: 1 } },
    ]) errorCode(() => prepareChanged({ questions: invalid }), 'invalid_request')
  })
})

describe('evaluation answer contract', () => {
  it('preserves fractional scores and narrows question/choice keys', () => {
    const result = validateEvaluationAnswers(questions, answers())
    expect(result.relevant.probability).toBe(0.73)
    expect(result.quality.score).toBe(1.6)
    expect(result.quality.confidence).toBeNull()
    expect(result.route.confidence).toBeNull()
    expectTypeOf(result.route.choice).toEqualTypeOf<'review' | 'archive'>()
    expectTypeOf(result.relevant.probability).toEqualTypeOf<number>()
    expectTypeOf(result.route.probabilities).toEqualTypeOf<Readonly<Record<'review' | 'archive', number>>>()
  })

  it('allows only present valid diagnostic confidence; ignores unowned prose', () => {
    const raw = { ...answers(), route: { ...answers().route, confidence: 0, explanation: 'Not part of the public answer' } }
    const result = validateEvaluationAnswers(questions, raw)
    expect(result.route.confidence).toBe(0)
    expect(result.route).not.toHaveProperty('explanation')
    errorCode(() => validateEvaluationAnswers(questions, { ...raw, route: { ...raw.route, confidence: 2 } }), 'invalid_response')
  })

  it('rejects missing/extra answers and type mismatches', () => {
    const raw = answers()
    for (const changed of [
      { route: raw.route, quality: raw.quality }, { ...raw, unrequested: raw.relevant },
      { ...raw, relevant: { type: 'noul', noul: 0.9 } }, { ...raw, relevant: { type: 'boolean', probability: '0.9' } },
    ]) errorCode(() => validateEvaluationAnswers(questions, changed), 'invalid_response')
  })

  it('rejects absent, partial, nonfinite and inconsistent probability distributions', () => {
    for (const probabilities of [{}, { review: 1 }, { review: 1, archive: 1 }, { review: NaN, archive: 0 }, { review: -0.1, archive: 1.1 }, { review: 0.5, other: 0.5 }]) {
      errorCode(() => validateEvaluationAnswers(questions, { ...answers(), route: { ...answers().route, probabilities } }), 'invalid_response')
    }
    errorCode(() => validateEvaluationAnswers(questions, { ...answers(), route: { ...answers().route, choice: 'archive' } }), 'invalid_response')
    errorCode(() => validateEvaluationAnswers(questions, { ...answers(), quality: { ...answers().quality, score: 2 } }), 'invalid_response')
  })

  it('supports tied choices and explicitly bounded numeric tolerances', () => {
    const raw = { ...answers(), route: { ...answers().route, choice: 'archive', probabilities: { archive: 0.5, review: 0.5 } } }
    expect(validateEvaluationAnswers(questions, raw).route.choice).toBe('archive')
    const rounded = { ...raw, quality: { ...raw.quality, score: 1.6001 } }
    errorCode(() => validateEvaluationAnswers(questions, rounded), 'invalid_response')
    expect(validateEvaluationAnswers(questions, rounded, { tolerance: 0.001 }).quality.score).toBe(1.6001)
  })

  it('preserves prototype-sensitive question and option keys as own data', () => {
    const q: EvaluationQuestions = Object.fromEntries([['__proto__', { type: 'choice', instructions: 'Choose', criteria: Object.fromEntries([['constructor', 'A'], ['__proto__', 'B']]) }]])
    const raw = JSON.parse('{"__proto__":{"type":"choice","choice":"__proto__","probabilities":{"constructor":0.1,"__proto__":0.9}}}')
    const result = validateEvaluationAnswers(q, raw)
    expect(Object.hasOwn(result, '__proto__')).toBe(true)
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype)
    expect(Object.prototype).not.toHaveProperty('probabilities')
    expect(result['__proto__']).toHaveProperty('choice', '__proto__')
  })
})

describe('bounded JSON and errors', () => {
  const bounds = { maxBytes: 1_024, maxDepth: 8, maxNodes: 100 }
  it('rejects duplicate decoded keys before JSON can overwrite them', () => {
    for (const text of ['{"a":1,"a":2}', '{"a":1,"\\u0061":2}', '{"outer":{"a":1,"a":2}}']) {
      errorCode(() => parseEvaluationJson(text, bounds), 'invalid_response')
    }
    expect(parseEvaluationJson('{"a":1,"b":{"a":2}}', bounds)).toEqual({ a: 1, b: { a: 2 } })
  })
  it.each(['', '{} {}', '{"a":}', '[1,]', '{"a":01}', '1e400', '{"a":"\\q"}', '{"a":true,}'])('rejects invalid JSON %s', text => {
    errorCode(() => parseEvaluationJson(text, bounds), 'invalid_response')
  })
  it('round-trips escaped strings and enforces bytes, depth and nodes', () => {
    const value = { text: 'quote " slash \\ newline\n unicode \u263a', array: [true, null, 1.2e-3] }
    const encoded = encodeEvaluationJson(value, bounds)
    expect(parseEvaluationJson(encoded, bounds)).toEqual(value)
    errorCode(() => parseEvaluationJson(encoded, { ...bounds, maxBytes: 10 }), 'invalid_response')
    errorCode(() => parseEvaluationJson('[[[0]]]', { ...bounds, maxDepth: 1 }), 'invalid_response')
    errorCode(() => parseEvaluationJson('[1,2,3]', { ...bounds, maxNodes: 2 }), 'invalid_response')
  })
  it('validates numeric limits instead of silently clamping configuration', () => {
    expect(resolveEvaluationLimits().maxRequestBytes).toBe(1_048_576)
    expect(resolveEvaluationLimits({ tolerance: 0 }).tolerance).toBe(0)
    for (const limits of [{ tolerance: -1 }, { tolerance: NaN }, { tolerance: 0.5 }, { maxDepth: 0 }, { maxNodes: Infinity }]) {
      errorCode(() => resolveEvaluationLimits(limits), 'invalid_request')
    }
  })
  it('has safe structural errors independent of prototype identity', () => {
    const error = new EvaluationError('rate_limit', { provider: 'fixture', submission: 'responded', httpStatus: 429, retryAfterMs: 2_000 })
    expect(isEvaluationError({ ...error })).toBe(true)
    expect(isEvaluationError({ ...error, retryable: false })).toBe(false)
    expect(isEvaluationError({ ...error, code: 'made-up' })).toBe(false)
    expect(isEvaluationError(new Error('not an evaluation error'))).toBe(false)
    expect(error.retryable).toBe(true)
    expect(new EvaluationError('auth').retryable).toBe(false)
    expect(error).not.toHaveProperty('cause')
  })
})

it('rejects null and inherited control-plane records with typed errors', () => {
  errorCode(() => prepareEvaluationRequest(null as unknown as AIEvaluationRequest, model), 'invalid_request')
  errorCode(() => prepareEvaluationRequest(Object.create(request()) as AIEvaluationRequest, model), 'invalid_request')
  errorCode(() => prepareEvaluationRequest(request(), null as unknown as ModelOption), 'invalid_request')
  errorCode(() => resolveEvaluationLimits({ maxDepth: 129 }), 'invalid_request')
  errorCode(() => resolveEvaluationLimits({ maxRequestBytes: 16_777_217 }), 'invalid_request')
})
