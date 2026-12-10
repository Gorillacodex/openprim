import { cloudflareTest } from '@cloudflare/vitest-pool-workers'
import { defineConfig } from 'vitest/config'

const MODEL = { name: 'models/fixture-text', displayName: 'Fixture text', supportedGenerationMethods: ['generateContent'] }
const GENERATED = { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"title":"Hello"}' }] } }],
  usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 4 } }

// A fake Google for the workerd tests (src/**/*.cf.test.ts): every fetch the Worker makes lands here, after workerd has
// validated its init. The made-up key in x-goog-api-key picks the answer.
async function outbound(request: Request): Promise<Response> {
  const url = new URL(request.url)
  // A followed redirect would land here and answer a valid list and generation, so following it would pass for success.
  if (url.hostname === 'redirect-target.test') return Response.json({ models: [MODEL], ...GENERATED })
  if (url.origin !== 'https://generativelanguage.googleapis.com' || url.searchParams.has('key')) return new Response('unexpected', { status: 599 })
  const key = request.headers.get('x-goog-api-key')
  if (key === 'workerd-redirect') return new Response(null, { status: 307, headers: { location: 'https://redirect-target.test' + url.pathname } })
  if (key === 'workerd-invalid-key') {
    return Response.json({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT',
      details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID', domain: 'googleapis.com' }] } }, { status: 400 })
  }
  if (key !== 'workerd-ok') return Response.json({ error: { code: 403, status: 'PERMISSION_DENIED' } }, { status: 403 })
  if (request.method === 'GET' && url.pathname === '/v1beta/models') return Response.json({ models: [MODEL] })
  if (request.method === 'POST' && url.pathname === '/v1beta/models/fixture-text:generateContent') return Response.json(GENERATED)
  return Response.json({ error: { code: 404 } }, { status: 404 })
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
