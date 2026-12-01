import { describe, expect, it, vi } from 'vitest'
import { MailProviderError } from '@openprim/mail'
import { createEmailChannel } from './email.js'
import { notify, type RenderedMessage } from './index.js'

describe('createEmailChannel', () => {
  it('calls fake mail.send with the mapped MailMessage', async () => {
    /** @type {import('@openprim/mail').MailMessage | undefined} */
    let captured
    const mail = {
      send: vi.fn(async (msg) => {
        captured = structuredClone(msg)
        return { id: 'mail-1', provider: 'fake' }
      }),
    }

    const channel = createEmailChannel(mail)
    const rendered: RenderedMessage = {
      subject: 'Hello Dana',
      body: 'Your order shipped',
      html: '<p>Your order shipped</p>',
    }
    const result = await channel.send(rendered, {
      to: 'user@example.com',
      from: 'noreply@example.com',
      idempotencyKey: 'evt-1:email',
    })

    expect(result).toEqual({ ok: true, id: 'mail-1' })
    expect(captured).toEqual({
      from: 'noreply@example.com',
      to: 'user@example.com',
      subject: 'Hello Dana',
      text: 'Your order shipped',
      html: '<p>Your order shipped</p>',
      idempotencyKey: 'evt-1:email',
    })
  })

  it('notify escapes data in the HTML part and leaves the text part as is', async () => {
    let captured: import('@openprim/mail').MailMessage | undefined
    const mail = {
      send: vi.fn(async (msg: import('@openprim/mail').MailMessage) => {
        captured = structuredClone(msg)
        return { id: 'mail-1', provider: 'fake' }
      }),
    }
    const name = '<a href="https://evil.example/">Dana</a>'

    const results = await notify(
      {
        type: 'lead.created',
        userId: 'agent-1',
        template: { subject: 'New lead: {{name}}', body: 'Lead: {{name}}', html: '<p>Lead: {{name}}</p>' },
        data: { name },
        recipients: { email: { to: 'agent@example.com', from: 'noreply@example.com' } },
      },
      {
        adapters: [createEmailChannel(mail)],
        preferences: { getEnabledChannels: async () => ['email'] },
        dedup: { seen: async () => false, mark: async () => {} },
      },
    )

    expect(results).toEqual([{ channel: 'email', status: 'sent', id: 'mail-1' }])
    expect(captured?.html).toBe('<p>Lead: &lt;a href=&quot;https://evil.example/&quot;&gt;Dana&lt;/a&gt;</p>')
    expect(captured?.text).toBe(`Lead: ${name}`)
    expect(captured?.subject).toBe(`New lead: ${name}`)
  })

  it('surfaces mail failure as channel Result (retryable)', async () => {
    const mail = {
      send: vi.fn(async () => {
        throw new MailProviderError('provider 503', 'fake', true)
      }),
    }

    const channel = createEmailChannel(mail)
    const result = await channel.send(
      { body: 'hi' },
      { to: 'u@example.com', from: 'noreply@example.com' },
    )

    expect(result).toEqual({
      ok: false,
      error: {
        message: 'provider 503',
        retryable: true,
        code: 'MailProviderError',
      },
    })
  })
})
