import { cloudflareTest } from '@cloudflare/vitest-pool-workers'
import { defineConfig } from 'vitest/config'

// The outbound network of the workerd tests (src/**/*.cf.test.ts): every fetch the Worker makes lands here, after workerd
// has validated its init, so nothing reaches a real host.
async function outbound(request: Request): Promise<Response> {
  const url = new URL(request.url)
  if (url.hostname === 'redirect-target.test') return new Response('followed', { status: 200 })
  if (url.hostname !== 'outbound.test') return new Response('unexpected host', { status: 599 })
  const redirect = /^\/redirect\/(\d{3})$/.exec(url.pathname)
  if (redirect) return new Response('moved', { status: Number(redirect[1]), headers: { location: 'https://redirect-target.test/landing' } })
  const bytes = /^\/bytes\/(\d+)$/.exec(url.pathname)
  if (bytes) return new Response(new Uint8Array(Number(bytes[1])))
  switch (url.pathname) {
    case '/ok': return new Response('ok')
    case '/echo': return Response.json({ method: request.method, authorization: request.headers.get('authorization'), body: await request.text() })
    case '/slow': await new Promise(resolve => setTimeout(resolve, 2_000)); return new Response('late')
    case '/late-body': {
      // The status and the first bytes at once, the rest after 1.5 s.
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('first '))
          setTimeout(() => { controller.enqueue(new TextEncoder().encode('last')); controller.close() }, 1_500)
        },
      })
      return new Response(body, { headers: { 'content-type': 'text/plain' } })
    }
    default: return new Response('not found', { status: 404 })
  }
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
