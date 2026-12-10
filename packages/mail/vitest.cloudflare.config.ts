import { cloudflareTest } from '@cloudflare/vitest-pool-workers'
import { defineConfig } from 'vitest/config'

// A fake Resend for the workerd tests (src/**/*.cf.test.ts): every fetch the Worker makes lands here, after workerd has
// validated its init. The made-up key in the Authorization header picks the answer.
async function outbound(request: Request): Promise<Response> {
  const url = new URL(request.url)
  // A followed redirect would land here and answer a valid acknowledgment, so following it would pass for success.
  if (url.hostname === 'redirect-target.test') return Response.json({ id: 'followed-redirect' })
  if (url.href !== 'https://api.resend.com/emails' || request.method !== 'POST') return new Response('unexpected', { status: 599 })
  const auth = request.headers.get('authorization')
  if (auth === 'Bearer re_workerd_redirect') return new Response(null, { status: 307, headers: { location: 'https://redirect-target.test/emails' } })
  if (auth !== 'Bearer re_workerd_ok') return Response.json({ name: 'validation_error' }, { status: 401 })
  const body = await request.json() as { to?: unknown }
  return Response.json({ id: Array.isArray(body.to) && body.to.length === 1 ? 'workerd-message' : 'unexpected-body' })
}

export default defineConfig({
  plugins: [
    cloudflareTest({
      miniflare: {
        compatibilityDate: '2026-08-19',
        compatibilityFlags: ['nodejs_compat'],
        outboundService: outbound,
      },
    }),
  ],
  test: {
    include: ['src/**/*.cf.test.ts'],
  },
})
