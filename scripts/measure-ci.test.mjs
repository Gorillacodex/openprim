import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import { test } from 'node:test'

const script = fileURLToPath(new URL('./measure-ci.mjs', import.meta.url))
const invoke = code => spawnSync(process.execPath, [script, 'fixture', '--', process.execPath, '-e', code], { encoding: 'utf8', timeout: 5000, env: { ...process.env, PRIVATE_FIXTURE: 'never-print-this-environment-value' } })

test('measurement preserves success, failure and child output without dumping environment', () => {
  for (const code of [0, 7]) {
    const result = invoke(`console.log('child-output'); process.exit(${code})`)
    assert.equal(result.status, code, result.stderr)
    assert.equal(result.stdout, 'child-output\n')
    const records = result.stderr.trim().split('\n').map(line => JSON.parse(line.replace('[ci-measure] ', '')))
    assert.equal(records[0].event, 'start')
    assert.equal(records[1].event, 'end')
    assert.equal(records[1].code, code)
    assert.ok(records[1].elapsedMs >= 0)
    assert.doesNotMatch(result.stderr, /never-print-this-environment-value/)
  }
})

test('measurement preserves a child termination signal', () => {
  const result = invoke("process.kill(process.pid, 'SIGTERM')")
  assert.equal(result.signal, 'SIGTERM')
  assert.match(result.stderr, /"signal":"SIGTERM"/)
})

test('termination is forwarded to the owned child process group', { timeout: 5000 }, async () => {
  const child = spawn(process.execPath, [script, 'fixture', '--', process.execPath, '-e', "console.log('ready'); setInterval(() => {}, 1000)"], { stdio: ['ignore', 'pipe', 'pipe'] })
  const closed = once(child, 'close')
  let output = ''
  child.stderr.on('data', data => { output += data })
  try {
    await once(child.stdout, 'data')
    child.kill('SIGTERM')
    const [code, signal] = await closed
    assert.equal(code, null)
    assert.equal(signal, 'SIGTERM')
    assert.match(output, /"event":"end"/)
  } finally { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL') }
})

test('invalid invocation and missing command fail explicitly', () => {
  const invalid = spawnSync(process.execPath, [script, 'invalid stage', '--', process.execPath], { encoding: 'utf8', timeout: 5000 })
  assert.equal(invalid.status, 2)
  const missing = spawnSync(process.execPath, [script, 'fixture', '--', '/definitely-not-a-ci-command'], { encoding: 'utf8', timeout: 5000 })
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /command failed to start: ENOENT/)
})

test('the checks workflow runs the complete gate within the resource budget', () => {
  const source = readFileSync(new URL('../.github/workflows/checks.yml', import.meta.url), 'utf8')
  assert.match(source, /BUILD_RESOURCE_AWARE: '1'/)
  assert.match(source, /run: node scripts\/measure-ci\.mjs gate -- pnpm gate/)
  assert.doesNotMatch(source, /BUILD_NO_CAP|BUILD_NO_LOCK/)
})
