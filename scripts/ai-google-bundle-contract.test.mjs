import test from 'node:test'
import assert from 'node:assert/strict'
import { assertGoogleSdkFreeBundle } from '../tools/ai-google-bundle-contract.mjs'

test('native Google transport bundle is accepted without an external SDK import', () => {
  assert.doesNotThrow(() => assertGoogleSdkFreeBundle('function makeGoogleAdapter() { return fetch; }', { inputs: { 'packages/ai/dist/google.js': {} }, outputs: {} }))
})
test('Google SDK references and alternate adapters cannot pass the bundle gate', () => {
  for (const token of ['@google/genai', 'GoogleGenAI', 'makeOpenAiCompatAdapter', 'makeAnthropicAdapter', 'makeMockAdapter']) assert.throws(() => assertGoogleSdkFreeBundle('makeGoogleAdapter ' + token, {}), /forbidden/)
})
test('metafile catches SDK code even when bundle symbols are renamed', () => {
  assert.throws(() => assertGoogleSdkFreeBundle('makeGoogleAdapter', { inputs: { 'node_modules/.pnpm/@google+genai@2.18.0/index.js': {} } }), /SDK/)
  assert.throws(() => assertGoogleSdkFreeBundle('makeGoogleAdapter', { outputs: { 'out.js': { imports: [{ path: '@google/genai' }] } } }), /SDK/)
})
test('missing adapter and unexpectedly large runtime fail closed', () => {
  assert.throws(() => assertGoogleSdkFreeBundle('unrelated', {}), /missing/)
  assert.throws(() => assertGoogleSdkFreeBundle('makeGoogleAdapter' + 'x'.repeat(32768), {}), /budget/)
})
