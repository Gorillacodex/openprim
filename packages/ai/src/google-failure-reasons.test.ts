import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeGoogleAdapter } from './google.js'
import {
  AuthError, FatalError, GenerationResponseError, QuotaExhaustedError, RateLimitError, TransientError,
  redactProviderMessage, withTimeout, type AIRequest,
} from './index.js'

// Why a Google call failed, carried on the typed error as `failure` (the reason, the HTTP status, Google's status word, its
// ErrorInfo reason and its own message with anything key-like removed), so a host can tell a person what happened. The
// error classes and their `.message` (no provider text) are unchanged.

const KEY = 'AIzaSyFixtureFixtureFixtureFixture12345'
const request: AIRequest = { model: 'gemini-fixture', messages: [{ role: 'user', content: 'bounded synthetic fixture' }] }
const ok = {
  candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: 'fine' }] } }],
  usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 },
}
const googleError = (code: number, status: string, message: string, reasons: string[] = []) => ({
  error: { code, status, message, details: reasons.map(reason => ({ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: 'googleapis.com' })) },
})
const answer = (status: number, body: unknown) => vi.fn(async () => Response.json(body, { status }))
const failureOf = (promise: Promise<unknown>) => promise.then(() => { throw new Error('expected a failure') }, (error: unknown) => error as Error & { failure?: Record<string, unknown> })

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Google failure reasons', () => {
  it.each([
    ['prepaid credits used up (402)', 402, googleError(402, 'RESOURCE_EXHAUSTED', 'Your prepayment credits are depleted. Please go to AI Studio at https://ai.studio/projects to manage your project and billing.'), FatalError, 'billing'],
    ['credits wording on a 429', 429, googleError(429, 'RESOURCE_EXHAUSTED', 'Your prepayment credits are depleted.'), QuotaExhaustedError, 'billing'],
    ['billing not enabled (400 FAILED_PRECONDITION)', 400, googleError(400, 'FAILED_PRECONDITION', 'Gemini API free tier is not available in your country. Please enable billing on your project in Google AI Studio.'), FatalError, 'billing'],
    ['a quota used up (429)', 429, googleError(429, 'RESOURCE_EXHAUSTED', 'You exceeded your current quota, please check your plan.'), QuotaExhaustedError, 'quota'],
    // Google's own quota text names billing too: it is a quota, not credits used up.
    ["a quota used up, in Google's words (429)", 429, googleError(429, 'RESOURCE_EXHAUSTED', 'You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits.'), QuotaExhaustedError, 'quota'],
    ['too many requests (429, no status)', 429, {}, RateLimitError, 'rate_limit'],
    ['a key Google does not know (400 API_KEY_INVALID)', 400, googleError(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.', ['API_KEY_INVALID']), AuthError, 'key_invalid'],
    ['unauthenticated (401)', 401, googleError(401, 'UNAUTHENTICATED', 'Request had invalid authentication credentials.'), AuthError, 'key_invalid'],
    ['a key reported as leaked (403)', 403, googleError(403, 'PERMISSION_DENIED', 'Your API key was reported as leaked. Please use another API key.'), AuthError, 'key_invalid'],
    ['the API not enabled (403 SERVICE_DISABLED)', 403, googleError(403, 'PERMISSION_DENIED', 'Generative Language API has not been used in project 123 before or it is disabled.', ['SERVICE_DISABLED']), AuthError, 'permission_denied'],
    ['a key restricted to other sites (403 API_KEY_HTTP_REFERRER_BLOCKED)', 403, googleError(403, 'PERMISSION_DENIED', 'Requests from referer <empty> are blocked.', ['API_KEY_HTTP_REFERRER_BLOCKED']), AuthError, 'permission_denied'],
    ['a model that is not there (404)', 404, googleError(404, 'NOT_FOUND', 'models/gemini-fixture is not found for API version v1beta, or is not supported for generateContent.'), FatalError, 'model_not_found'],
    ['any other refusal (400)', 400, googleError(400, 'INVALID_ARGUMENT', 'Request contains an invalid argument.'), FatalError, 'bad_request'],
    ['Google overloaded (503)', 503, googleError(503, 'UNAVAILABLE', 'The model is overloaded. Please try again later.'), TransientError, 'unavailable'],
  ] as const)('%s', async (_label, status, body, Type, reason) => {
    vi.stubGlobal('fetch', answer(status, body))
    const failure = await failureOf(makeGoogleAdapter({ apiKey: KEY }).callWithMetadata(request))
    expect(failure).toBeInstanceOf(Type)
    expect(failure.message).toBe('Google generation request failed')
    const sent = (body as { error?: { status?: string; message?: string; details?: { reason: string }[] } }).error
    expect(failure.failure).toEqual({
      reason, httpStatus: status,
      ...(sent?.status === undefined ? {} : { status: sent.status }),
      ...(sent?.details?.[0] === undefined ? {} : { detailReason: sent.details[0].reason }),
      ...(sent?.message === undefined ? {} : { providerMessage: sent.message }),
    })
  })

  it('an error answer with no JSON keeps its HTTP status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>bad gateway</html>', { status: 502 })))
    const failure = await failureOf(makeGoogleAdapter({ apiKey: KEY }).callWithMetadata(request))
    expect(failure).toBeInstanceOf(TransientError)
    expect(failure.failure).toEqual({ reason: 'unavailable', httpStatus: 502 })
  })

  it('Google unreachable is a network failure', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed ' + KEY) }))
    const failure = await failureOf(makeGoogleAdapter({ apiKey: KEY }).callWithMetadata(request))
    expect(failure).toBeInstanceOf(TransientError)
    expect(failure.failure).toEqual({ reason: 'network' })
  })

  it('a successful answer that is not JSON is an invalid response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{')))
    const failure = await failureOf(makeGoogleAdapter({ apiKey: KEY }).callWithMetadata(request))
    expect(failure).toBeInstanceOf(GenerationResponseError)
    expect(failure.failure).toEqual({ reason: 'invalid_response' })
  })

  it("never carries the key, a key-shaped token or a key= value in Google's message", async () => {
    const other = 'AIzaSyOtherOtherOtherOtherOtherOther9876'
    const long = 'x'.repeat(600)
    vi.stubGlobal('fetch', answer(400, googleError(400, 'INVALID_ARGUMENT', `bad ${KEY} and ${other} at https://x.invalid/v1?key=${KEY}&alt=json token=Ab3dEf6hIj9kLm2nOp5qRs8tUv1w ${long}`)))
    const failure = await failureOf(makeGoogleAdapter({ apiKey: KEY }).callWithMetadata(request))
    const text = String(failure.failure?.providerMessage)
    expect(text).not.toContain(KEY)
    expect(text).not.toContain(other)
    expect(text).not.toContain('Ab3dEf6hIj9kLm2nOp5qRs8tUv1w')
    expect(text).toContain('[redacted]')
    expect(text.length).toBeLessThanOrEqual(300)
    expect(JSON.stringify(failure)).not.toContain(KEY)
  })

  it('redactProviderMessage keeps plain words, including long ones', () => {
    expect(redactProviderMessage('Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests', KEY))
      .toBe('Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests')
    expect(redactProviderMessage('  two\n\nlines  ')).toBe('two lines')
  })

  it('the model list carries the reason too', async () => {
    vi.stubGlobal('fetch', answer(403, googleError(403, 'PERMISSION_DENIED', 'Generative Language API has not been used in project 123 before or it is disabled.', ['SERVICE_DISABLED'])))
    const failure = await failureOf(makeGoogleAdapter({ apiKey: KEY }).listModels())
    expect(failure).toBeInstanceOf(AuthError)
    expect(failure.failure).toMatchObject({ reason: 'permission_denied', httpStatus: 403, detailReason: 'SERVICE_DISABLED' })
  })

  it('an injected client error is typed by its status and wording', async () => {
    const createClient = () => ({ models: { generateContent: async () => { throw Object.assign(new Error('Your prepayment credits are depleted. ' + KEY), { status: 402 }) } } })
    const failure = await failureOf(makeGoogleAdapter({ apiKey: KEY, createClient } as never).call(request))
    expect(failure).toBeInstanceOf(FatalError)
    expect(failure.failure).toMatchObject({ reason: 'billing', httpStatus: 402 })
    expect(String(failure.failure?.providerMessage)).not.toContain(KEY)
  })

  describe('a reply blocked by the safety filters (the text call)', () => {
    it.each(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION'])('finish reason %s with no text', async finishReason => {
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ...ok, candidates: [{ finishReason, content: { role: 'model', parts: [] } }] })))
      const failure = await failureOf(makeGoogleAdapter({ apiKey: KEY }).call(request))
      expect(failure).toBeInstanceOf(GenerationResponseError)
      expect(failure.failure).toEqual({ reason: 'blocked', status: finishReason })
    })

    it('a prompt Google blocked (promptFeedback.blockReason, no candidate)', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' }, usageMetadata: ok.usageMetadata })))
      const failure = await failureOf(makeGoogleAdapter({ apiKey: KEY }).call(request))
      expect(failure).toBeInstanceOf(GenerationResponseError)
      expect(failure.failure).toEqual({ reason: 'blocked', status: 'PROHIBITED_CONTENT' })
    })

    it('a safety rating marked blocked', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ...ok, promptFeedback: { safetyRatings: [{ blocked: true }] } })))
      const failure = await failureOf(makeGoogleAdapter({ apiKey: KEY }).callWithMetadata(request))
      expect(failure.failure).toEqual({ reason: 'blocked' })
    })

    it('callWithMetadata still answers with the block in its metadata', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ...ok, candidates: [{ finishReason: 'SAFETY', content: { role: 'model', parts: [] } }] })))
      const result = await makeGoogleAdapter({ apiKey: KEY }).callWithMetadata(request)
      expect(result.metadata.finishReason).toBe('SAFETY')
    })
  })
})

describe('withTimeout', () => {
  it('a deadline passed is a timeout', async () => {
    const failure = await failureOf(withTimeout(new Promise(() => {}), 1))
    expect(failure).toBeInstanceOf(TransientError)
    expect(failure.failure).toEqual({ reason: 'timeout' })
  })
})

describe('the wait Google asks for (retryAfterMs)', () => {
  const retryInfo = (retryDelay: string) => ({ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay })

  it("a 429 quota answer with RetryInfo carries its retryDelay", async () => {
    const body = googleError(429, 'RESOURCE_EXHAUSTED', 'You exceeded your current quota, please check your plan and billing details.')
    body.error.details.push({ '@type': 'type.googleapis.com/google.rpc.QuotaFailure' } as never, retryInfo('34s') as never)
    vi.stubGlobal('fetch', answer(429, body))
    const failure = await failureOf(makeGoogleAdapter({ apiKey: KEY }).call(request))
    expect(failure).toBeInstanceOf(QuotaExhaustedError)
    expect(failure.failure).toMatchObject({ reason: 'quota', httpStatus: 429, retryAfterMs: 34_000 })
  })

  it.each([['0.5s', 500], ['1.000340s', 1_001], ['0s', 0]])('RetryInfo %s is %d ms', async (delay, ms) => {
    const body = googleError(503, 'UNAVAILABLE', 'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.')
    body.error.details.push(retryInfo(delay) as never)
    vi.stubGlobal('fetch', answer(503, body))
    const failure = await failureOf(makeGoogleAdapter({ apiKey: KEY }).call(request))
    expect(failure).toBeInstanceOf(TransientError)
    expect(failure.failure).toMatchObject({ reason: 'unavailable', retryAfterMs: ms })
  })

  it('a malformed retryDelay is no wait', async () => {
    const body = googleError(429, 'RESOURCE_EXHAUSTED', 'quota')
    body.error.details.push(retryInfo('soon') as never)
    vi.stubGlobal('fetch', answer(429, body))
    const failure = await failureOf(makeGoogleAdapter({ apiKey: KEY }).call(request))
    expect(failure.failure).not.toHaveProperty('retryAfterMs')
  })

  it('a Retry-After header when the answer has no RetryInfo', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(googleError(503, 'UNAVAILABLE', 'The model is overloaded.'), { status: 503, headers: { 'retry-after': '2' } })))
    const failure = await failureOf(makeGoogleAdapter({ apiKey: KEY }).call(request))
    expect(failure.failure).toMatchObject({ reason: 'unavailable', httpStatus: 503, retryAfterMs: 2_000 })
  })

  it('RetryInfo wins over the header', async () => {
    const body = googleError(429, 'RESOURCE_EXHAUSTED', 'quota')
    body.error.details.push(retryInfo('3s') as never)
    vi.stubGlobal('fetch', vi.fn(async () => Response.json(body, { status: 429, headers: { 'retry-after': '9' } })))
    const failure = await failureOf(makeGoogleAdapter({ apiKey: KEY }).call(request))
    expect(failure.failure).toMatchObject({ retryAfterMs: 3_000 })
  })

  it('an error answer with no JSON keeps the header\'s wait', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>busy</html>', { status: 503, headers: { 'retry-after': '1' } })))
    const failure = await failureOf(makeGoogleAdapter({ apiKey: KEY }).callWithMetadata(request))
    expect(failure).toBeInstanceOf(TransientError)
    expect(failure.failure).toEqual({ reason: 'unavailable', httpStatus: 503, retryAfterMs: 1_000 })
  })

  it("an injected client's error keeps a numeric retryAfterMs and drops any other", async () => {
    const createClient = () => ({ models: { generateContent: async () => { throw new TransientError('x', 'google', undefined, { reason: 'unavailable', retryAfterMs: 'later' as never }) } } })
    const failure = await failureOf(makeGoogleAdapter({ apiKey: KEY, createClient } as never).call(request))
    expect(failure.failure).toEqual({ reason: 'unavailable' })
  })
})
