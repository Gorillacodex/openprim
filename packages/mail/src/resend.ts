import type { CreateEmailOptions } from 'resend'
import { isOutboundFetchError, outboundFetch } from '@openprim/util/outbound-fetch'
import {
  MailProviderError,
  MailValidationError,
  type MailAdapter,
  type MailMessage,
  type MailResult,
} from './index.js'

export type ResendAdapterConfig = {
  apiKey: string
  fetchImpl?: typeof fetch
}

function toList(value: string | string[]): string[] {
  return Array.isArray(value) ? value : [value]
}

function toResendPayload(msg: MailMessage): CreateEmailOptions {
  const base = {
    from: msg.from,
    to: toList(msg.to),
    cc: msg.cc ? toList(msg.cc) : undefined,
    bcc: msg.bcc ? toList(msg.bcc) : undefined,
    subject: msg.subject,
    headers: msg.headers,
    replyTo: msg.replyTo,
    tags: msg.tags
      ? Object.entries(msg.tags).map(([name, value]) => ({ name, value }))
      : undefined,
  }

  if (msg.html) {
    return { ...base, html: msg.html, text: msg.text }
  }
  return { ...base, text: msg.text! }
}

const MAX_RESPONSE_BYTES = 65536
function invalidResponse(): never { throw new MailProviderError('resend invalid response', 'resend', true) }
async function acknowledgment(response: Response): Promise<MailResult> {
  const declared = response.headers.get('content-length')
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')
    || (declared !== null && (!/^[0-9]{1,6}$/.test(declared) || Number(declared) > MAX_RESPONSE_BYTES)) || !response.body) {
    await response.body?.cancel().catch(() => undefined)
    return invalidResponse()
  }
  const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0, text = ''
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > MAX_RESPONSE_BYTES) invalidResponse()
      text += decoder.decode(chunk.value, { stream: true })
    }
    text += decoder.decode()
    const data: unknown = JSON.parse(text)
    if (!data || typeof data !== 'object' || Array.isArray(data)) invalidResponse()
    const id = (data as Record<string, unknown>).id
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,255}$/.test(id)) invalidResponse()
    return { id, provider: 'resend' }
  } catch { return invalidResponse() }
  finally { await reader.cancel().catch(() => undefined); reader.releaseLock() }
}

/** Original message mapping over one explicit provider request, without SDK logging or ambient routing. */
export function makeResendAdapter(config: ResendAdapterConfig): MailAdapter {
  const apiKey = config?.apiKey, fetcher = config?.fetchImpl === undefined ? globalThis.fetch : config.fetchImpl
  if (typeof apiKey !== 'string' || !/^[\x21-\x7e]{1,512}$/.test(apiKey)) throw new MailValidationError('Invalid Resend configuration', 'apiKey')
  if (typeof fetcher !== 'function') throw new MailValidationError('Invalid Resend configuration', 'fetchImpl')
  return {
    async send(msg: MailMessage): Promise<MailResult> {
      let body: string, originalKey: unknown
      try {
        const { replyTo, ...payload } = toResendPayload(msg)
        body = JSON.stringify({ ...payload, reply_to: replyTo })
        originalKey = msg.idempotencyKey
      } catch { throw new MailValidationError('Invalid mail message', 'message') }
      if (originalKey !== undefined && (typeof originalKey !== 'string' || !/^[\x21-\x7e]{1,256}$/.test(originalKey))) {
        throw new MailValidationError('Invalid original delivery key', 'idempotencyKey')
      }
      let response: Response
      try {
        // @openprim/util/outbound-fetch: redirect 'manual' (Workers refuse 'error'); a redirect is refused, never followed.
        response = await outboundFetch('https://api.resend.com/emails', { method: 'POST', credentials: 'omit', cache: 'no-store',
          headers: { authorization: 'Bearer ' + apiKey, 'content-type': 'application/json', accept: 'application/json',
            ...(originalKey === undefined ? {} : { 'Idempotency-Key': originalKey }) }, body }, { fetch: fetcher, timeoutMs: 15000 })
      } catch (error) {
        if (isOutboundFetchError(error) && error.code === 'redirect') throw new MailProviderError('resend request failed', 'resend', false, { status: error.status })
        throw new MailProviderError('resend request unavailable', 'resend', true)
      }
      if (response.redirected || !response.ok) {
        await response.body?.cancel().catch(() => undefined)
        throw new MailProviderError('resend request failed', 'resend', response.status === 429 || response.status >= 500, { status: response.status })
      }
      return acknowledgment(response)
    },
  }
}
