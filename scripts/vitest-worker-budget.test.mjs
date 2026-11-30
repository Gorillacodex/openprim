import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

const configUrl = new URL('../tooling/vitest-config/index.js', import.meta.url).href
function load(ci, preset, override = {}) {
  const env = { ...process.env }
  if (ci === undefined) delete env.CI
  else env.CI = ci
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
    `import { vitestConfig } from ${JSON.stringify(configUrl)}; console.log(JSON.stringify(vitestConfig[${JSON.stringify(preset)}](${JSON.stringify(override)})))`],
  { env, encoding: 'utf8', timeout: 15000 }))
}

test('CI presets bound nested workers without changing environments or test timeout defaults', () => {
  for (const [name, environment] of [['base', 'node'], ['react', 'jsdom']]) {
    const config = load('true', name)
    assert.equal(config.test.maxWorkers, 1)
    assert.equal(config.test.environment, environment)
    assert.equal(config.test.testTimeout, undefined)
    assert.equal(config.test.hookTimeout, undefined)
    assert.equal(config.test.fileParallelism, undefined)
    assert.equal(config.test.include, undefined)
    assert.equal(config.test.exclude, undefined)
  }
})

test('local presets and explicit consumer overrides retain original semantics', () => {
  assert.equal(load(undefined, 'base').test.maxWorkers, undefined)
  assert.equal(load(undefined, 'react').test.maxWorkers, undefined)
  assert.equal(load('', 'react').test.maxWorkers, undefined)
  const explicit = load('true', 'base', { test: { maxWorkers: 2, setupFiles: ['fixture-setup.ts'] } })
  assert.equal(explicit.test.maxWorkers, 2)
  assert.deepEqual(explicit.test.setupFiles, ['fixture-setup.ts'])
})

test('existing real database worker and timeout budgets are unchanged', () => {
  for (const ci of ['true', undefined]) {
    const config = load(ci, 'realPg')
    assert.equal(config.test.maxWorkers, 1)
    assert.equal(config.test.pool, 'forks')
    assert.equal(config.test.testTimeout, 180000)
    assert.equal(config.test.hookTimeout, 300000)
  }
})
