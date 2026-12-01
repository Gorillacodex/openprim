import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'

// Packages whose drizzle schema modules hosts hand to drizzle-kit, plus their runtime
// @openprim dependencies. drizzle-kit loads schema files through a CommonJS loader, which
// resolves package exports with the "require"/"default" conditions, never "import".
const REQUIRE_RESOLVABLE = [
  'audit',
  'auth',
  'content',
  'db',
  'forms',
  'jobs',
  'mail',
  'notifications',
  'record-store',
  'search',
  'util',
]

for (const dir of REQUIRE_RESOLVABLE) {
  test(`packages/${dir}: every export has a last "default" condition equal to "import"`, () => {
    const pkg = JSON.parse(readFileSync(resolve('packages', dir, 'package.json'), 'utf8'))
    for (const [subpath, conditions] of Object.entries(pkg.exports)) {
      if (typeof conditions?.import !== 'string') continue
      assert.equal(conditions.default, conditions.import, `${pkg.name} export ${subpath} needs "default": "${conditions.import}"`)
      assert.equal(Object.keys(conditions).at(-1), 'default', `${pkg.name} export ${subpath}: "default" must be the last condition`)
    }
  })
}
