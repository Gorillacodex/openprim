import { describe, expect, it, vi } from 'vitest'
import {
  AllModelsFailedError,
  AuthError,
  GenerationResponseError,
  RateLimitError,
  type AIAdapter,
  type AIRequest,
} from '@openprim/ai'
import { NoAdaptersConfiguredError } from './errors.js'
import { translateTexts } from './translate.js'

/** Answers each "- key: value" line of the prompt with "[en] value", or the given content. */
function adapter(content?: (req: AIRequest) => string): AIAdapter & { requests: AIRequest[] } {
  const requests: AIRequest[] = []
  return {
    provider: 'fixture',
    requests,
    async call(req) {
      requests.push(req)
      const text = String(req.messages[0]!.content)
      const out: Record<string, string> = {}
      for (const match of text.matchAll(/^- (\w+): (.*)$/gm)) out[match[1]!] = '[en] ' + match[2]
      return { content: content ? content(req) : JSON.stringify(out), model: req.model, provider: 'fixture', usage: { promptTokens: 1, completionTokens: 1 } }
    },
  }
}

describe('translateTexts', () => {
  it('sends the non-empty fields once, through the host chain and model, and returns every key', async () => {
    const fixture = adapter()
    const result = await translateTexts({
      sourceLocale: 'he', targetLocale: 'en', fields: { title: 'כותרת', empty: '  ', body: 'גוף' },
      fallbackChain: [{ adapter: fixture, model: 'fixture-model' }],
    })
    expect(result).toEqual({ fields: { title: '[en] כותרת', empty: '', body: '[en] גוף' }, model: 'fixture-model', provider: 'fixture' })
    expect(fixture.requests).toHaveLength(1)
    expect(fixture.requests[0]).toMatchObject({ model: 'fixture-model', temperature: 0, maxTokens: 8192 })
    const prompt = String(fixture.requests[0]!.messages[0]!.content)
    expect(prompt).toContain('from he to en')
    expect(prompt).not.toContain('empty')
  })

  it('makes no request when every field is empty', async () => {
    const fixture = adapter()
    expect(await translateTexts({ sourceLocale: 'he', targetLocale: 'en', fields: { a: '' }, fallbackChain: [{ adapter: fixture, model: 'm' }] }))
      .toEqual({ fields: { a: '' }, model: 'm', provider: 'fixture' })
    expect(fixture.requests).toHaveLength(0)
  })

  it('takes modelId over the first entry and passes the timeout and token cap', async () => {
    const fixture = adapter()
    vi.useFakeTimers()
    try {
      const slow: AIAdapter = { provider: 'slow', call: () => new Promise(() => undefined) }
      const pending = translateTexts({ sourceLocale: 'he', targetLocale: 'en', fields: { a: 'x' }, fallbackChain: [{ adapter: slow, model: 'm' }], timeoutMs: 50 })
      const caught = pending.catch((error: unknown) => error)
      await vi.advanceTimersByTimeAsync(60)
      expect(await caught).toBeInstanceOf(AllModelsFailedError)
    } finally {
      vi.useRealTimers()
    }
    const result = await translateTexts({ sourceLocale: 'he', targetLocale: 'en', fields: { a: 'x' }, fallbackChain: [{ adapter: fixture, model: 'm' }], modelId: 'picked', maxTokens: 100 })
    expect(result.model).toBe('picked')
    expect(fixture.requests[0]).toMatchObject({ model: 'picked', maxTokens: 100 })
  })

  it('fails closed on an empty chain and never uses default models', async () => {
    await expect(translateTexts({ sourceLocale: 'he', targetLocale: 'en', fields: { a: 'x' }, fallbackChain: [] })).rejects.toBeInstanceOf(NoAdaptersConfiguredError)
  })

  it('does not swallow provider errors', async () => {
    const refusing: AIAdapter = { provider: 'fixture', call: async () => { throw new AuthError('refused', 'fixture') } }
    await expect(translateTexts({ sourceLocale: 'he', targetLocale: 'en', fields: { a: 'x' }, fallbackChain: [{ adapter: refusing, model: 'm' }] })).rejects.toBeInstanceOf(AuthError)
    const limited: AIAdapter = { provider: 'fixture', call: async () => { throw new RateLimitError('later', 'fixture') } }
    const failure = await translateTexts({ sourceLocale: 'he', targetLocale: 'en', fields: { a: 'x' }, fallbackChain: [{ adapter: limited, model: 'm' }] }).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(AllModelsFailedError)
    expect((failure as AllModelsFailedError).lastError).toBeInstanceOf(RateLimitError)
  })

  it('an answer that is not the fields as JSON is an invalid response', async () => {
    for (const content of ['not json', JSON.stringify({ other: 'x' }), JSON.stringify({ a: '' })]) {
      await expect(translateTexts({ sourceLocale: 'he', targetLocale: 'en', fields: { a: 'x' }, fallbackChain: [{ adapter: adapter(() => content), model: 'm' }] }))
        .rejects.toBeInstanceOf(GenerationResponseError)
    }
  })

  it('reads a fenced JSON answer', async () => {
    const result = await translateTexts({ sourceLocale: 'he', targetLocale: 'en', fields: { a: 'x' }, fallbackChain: [{ adapter: adapter(() => '```json\n{"a":"done"}\n```'), model: 'm' }] })
    expect(result.fields).toEqual({ a: 'done' })
  })
})
