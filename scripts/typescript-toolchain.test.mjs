import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import test from 'node:test'

const require = createRequire(import.meta.url)

function versionOf(command) {
  const result = spawnSync(command, ['--version'], {
    encoding: 'utf8',
    env: process.env,
  })
  assert.equal(
    result.status,
    0,
    `${command} --version failed: ${(result.stderr || result.stdout || '').trim()}`,
  )
  return result.stdout.trim()
}

test('TypeScript 7 CLI runs alongside the TypeScript 6 programmatic API', () => {
  assert.match(versionOf('tsc'), /^Version 7\./)
  assert.match(versionOf('tsc6'), /^Version 6\./)

  const ts = require('typescript')
  assert.match(ts.version, /^6\./)
})
