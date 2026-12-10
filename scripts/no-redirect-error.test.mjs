// Cloudflare Workers' fetch accepts only redirect 'follow' or 'manual'; redirect 'error' throws a TypeError before any request,
// so a package that passes it works under Node and fails in every Worker. Outbound requests go through
// @openprim/util/outbound-fetch (redirect 'manual', a redirect answer is a typed error). This keeps 'error' from coming back
// in any package's source; tests may still name it (to assert it is never sent).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const SOURCE = /\.(?:[cm]?[jt]sx?)$/
const TEST = /\.(?:test|spec)\.[cm]?[jt]sx?$/
const REDIRECT_ERROR = /\bredirect\s*:\s*(['"`])error\1/

export function redirectErrorUses(text) {
  return text.split('\n').flatMap((line, index) => (REDIRECT_ERROR.test(line) ? [index + 1] : []))
}

function* sourceFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) yield* sourceFiles(path)
    else if (SOURCE.test(entry.name) && !TEST.test(entry.name)) yield path
  }
}

test('the pattern finds redirect "error" in each quoting and spacing, and nothing else', () => {
  assert.deepEqual(redirectErrorUses("fetch(u, { redirect: 'error' })"), [1])
  assert.deepEqual(redirectErrorUses('x\nfetch(u, { method: "GET", redirect:"error" })'), [2])
  assert.deepEqual(redirectErrorUses('fetch(u, { redirect : `error` })'), [1])
  assert.deepEqual(redirectErrorUses("fetch(u, { redirect: 'manual' })\nconst error = 'redirect'"), [])
})

test("no package source passes redirect 'error' to fetch (Workers refuse it)", () => {
  const found = []
  const packages = join(root, 'packages')
  for (const name of readdirSync(packages)) {
    let files
    try { files = [...sourceFiles(join(packages, name, 'src'))] } catch { continue }
    for (const file of files) {
      for (const line of redirectErrorUses(readFileSync(file, 'utf8'))) found.push(relative(root, file) + ':' + line)
    }
  }
  assert.deepEqual(found, [], "use @openprim/util/outbound-fetch (redirect 'manual') instead of redirect 'error': " + found.join(', '))
})
