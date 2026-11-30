import { build } from 'esbuild'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'

// Bundle actual published entrypoints, not source aliases. No dependency can hide behind an external.
for (const [entry, ceiling] of [['preload', 12_000], ['preload/browser', 8_000]]) {
  const result = await build({ stdin: { contents: `import * as api from './packages/util/dist/${entry}.js'; globalThis.preloadProof=api;`, resolveDir: process.cwd() }, bundle: true, write: false, platform: 'browser', format: 'esm', metafile: true })
  const code = result.outputFiles[0].text
  const inputs = Object.keys(result.metafile.inputs)
  assert(inputs.every((path) => !path.includes('node_modules')), `util/${entry} imported a runtime dependency: ${inputs}`)
  assert(!/from ["'](?:react|@tanstack|node:|cloudflare:)/.test(code), `util/${entry} leaks runtime imports`)
  assert(Buffer.byteLength(code) < ceiling, `util/${entry} exceeds its unminified budget`)
  console.log(`PRELOAD BUNDLE PASS: util/${entry}, ${Buffer.byteLength(code)} bytes / ${gzipSync(code).byteLength} gzip bytes; no framework dependencies`)
}
const core = await import('../packages/util/dist/preload.js')
assert.equal(typeof core.createPreloader, 'function')
const p = core.createPreloader({ ready: true })
assert.deepEqual(await p.schedule({ key: 'smoke', run: async () => undefined }).done, { status: 'ready' })
p.dispose()
const browser = await import('../packages/util/dist/preload/browser.js')
assert.equal(typeof browser.installPreloadPolicy(p), 'function') // Import and call remain safe without window/document.
console.log('PRELOAD SSR PASS: imports and no-browser policy do not require a browser global')
