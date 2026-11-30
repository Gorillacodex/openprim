import { fail, isMorningDocumentReadError } from './read-errors.js'

const maximum = 524288
export async function boundedJsonText(response: Response): Promise<string> {
  if (!response.body) fail()
  const reader = response.body.getReader()
  let completed = false
  try {
    if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) fail()
    const declared = response.headers.get('content-length')
    if (declared !== null && (!/^[0-9]{1,7}$/.test(declared) || Number(declared) > maximum)) fail()
    const decoder = new TextDecoder('utf-8', { fatal: true })
    let bytes = 0, source = ''
    for (;;) {
      const part = await reader.read()
      if (part.done) { completed = true; break }
      bytes += part.value.byteLength
      if (bytes > maximum) fail()
      source += decoder.decode(part.value, { stream: true })
    }
    source += decoder.decode()
    return source
  } catch (error) { if (isMorningDocumentReadError(error)) throw error; return fail() }
  finally {
    if (!completed) await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
/** Preserve the provider numeric lexeme using native JSON parse-with-source, not rounded Number arithmetic. */
export function sourceJson(text: string): unknown {
  try {
    return JSON.parse(text, (key: string, value: unknown, context?: { source?: string }) => {
      if (key !== 'amount' || typeof value !== 'number') return value
      if (!context || typeof context.source !== 'string') fail('MORNING_DOCUMENT_READ_UNSUPPORTED_RUNTIME')
      return context.source
    }) as unknown
  } catch (error) { if (isMorningDocumentReadError(error)) throw error; return fail() }
}
