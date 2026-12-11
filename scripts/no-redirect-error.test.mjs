// Cloudflare Workers' fetch accepts only redirect 'follow' or 'manual'; redirect 'error' throws a TypeError before any request,
// so a package that passes it works under Node and fails in every Worker. Outbound requests go through
// @openprim/util/outbound-fetch (redirect 'manual', a redirect answer is a typed error). This keeps 'error' from coming back:
// in package source, and as an expectation in tests, smoke tools and fixtures (a test that still expects 'error' fails CI
// once the source is right, as resend-smoke did). A line that names it on purpose (a test proving workerd refuses it, or that
// a caller's own redirect is overridden) carries the marker "redirect-error-allowed".
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const SOURCE = /\.(?:[cm]?[jt]sx?)$/
// Passing it: `redirect: 'error'`. Expecting it: `init.redirect, 'error'`, `.redirect).toBe('error')`, `redirect !== 'error'`.
const PATTERNS = [
  /\bredirect\s*:\s*(['"`])error\1/,
  /\bredirect\s*\)?\s*(?:,|\.toBe\(|\.toEqual\(|[!=]==?)\s*(['"`])error\1/,
]
const ALLOWED = 'redirect-error-allowed'

export function redirectErrorUses(text) {
  return text.split('\n').flatMap((line, index) => (!line.includes(ALLOWED) && PATTERNS.some(pattern => pattern.test(line)) ? [index + 1] : []))
}

function* sourceFiles(dir) {
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) yield* sourceFiles(path)
    else if (SOURCE.test(entry.name)) yield path
  }
}

test('the patterns find redirect "error" passed or expected, in each quoting and spacing, and nothing else', () => {
  assert.deepEqual(redirectErrorUses("fetch(u, { redirect: 'error' })"), [1])
  assert.deepEqual(redirectErrorUses('x\nfetch(u, { method: "GET", redirect:"error" })'), [2])
  assert.deepEqual(redirectErrorUses('fetch(u, { redirect : `error` })'), [1])
  assert.deepEqual(redirectErrorUses("assert.equal(init.redirect, 'error')"), [1])
  assert.deepEqual(redirectErrorUses("expect(init?.redirect).toBe('error')"), [1])
  assert.deepEqual(redirectErrorUses("if (init?.redirect !== 'error') throw x"), [1])
  assert.deepEqual(redirectErrorUses("expect(init).toMatchObject({ redirect: 'error' })"), [1])
  assert.deepEqual(redirectErrorUses("fetch(u, { redirect: 'manual' })\nconst error = 'redirect'\nexpect(init.redirect).toBe('manual')"), [])
  assert.deepEqual(redirectErrorUses("fetch(u, { redirect: 'error' }) // redirect-error-allowed: proves the runtime refuses it"), [])
})

test("no package source, test, smoke tool or fixture passes or expects redirect 'error' (Workers refuse it)", () => {
  const found = []
  const packages = join(root, 'packages')
  const roots = [join(root, 'tools'), ...readdirSync(packages).flatMap(name => ['src', 'tools', 'tests'].map(dir => join(packages, name, dir)))]
  for (const dir of roots) {
    for (const file of sourceFiles(dir)) {
      for (const line of redirectErrorUses(readFileSync(file, 'utf8'))) found.push(relative(root, file) + ':' + line)
    }
  }
  assert.deepEqual(found, [], "use @openprim/util/outbound-fetch (redirect 'manual') and expect 'manual': " + found.join(', '))
})
