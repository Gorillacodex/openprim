import { readBoundedText } from '@openprim/util/outbound-fetch'
import { fail, isMorningDocumentReadError } from './read-errors.js'

const maximum = 524288
/** The answer's JSON text, bounded in size and, with `timeoutMs`, in time (the rest of the call's budget). */
export async function boundedJsonText(response: Response, timeoutMs?: number): Promise<string> {
  if (!response.body) fail()
  const declared = response.headers.get('content-length')
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') ||
      (declared !== null && (!/^[0-9]{1,7}$/.test(declared) || Number(declared) > maximum))) {
    await response.body.cancel().catch(() => undefined)
    fail()
  }
  try { return await readBoundedText(response, { maxBytes: maximum, ...(timeoutMs === undefined ? {} : { timeoutMs }) }) }
  catch { return fail() }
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
