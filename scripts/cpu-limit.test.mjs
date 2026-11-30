import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const wrapper = fileURLToPath(new URL('./cpu-limit.sh', import.meta.url))
function fixture(run) {
  const root = mkdtempSync(join(tmpdir(), 'platform-cpu-test-'))
  const bin = join(root, 'bin'); mkdirSync(bin)
  const cache = join(root, 'cache'); mkdirSync(cache)
  const scripts = {
    nproc: 'if [ "$1" = --all ]; then echo 16; else echo "${TEST_NPROC:-4}"; fi',
    systemctl: 'exit 1',
    'systemd-run': 'echo forbidden-systemd; exit 99',
    nice: 'shift 2; exec "$@"',
    ionice: 'printf "io=%s\\n" "$*"; shift 2; if [ "$1" = -n ]; then shift 2; fi; exec "$@"',
    pnpm: 'if [ "$1" = bin ]; then echo "$TEST_BIN"; else exit 99; fi',
    taskset: 'if [ "$1" = -pc ]; then printf "pid affinity: %s\\n" "$TEST_AFFINITY"; else printf "selected=%s\\n" "$2"; shift 2; exec "$@"; fi',
    turbo: 'printf "executed=%s\\n" "$*"; printf "forks=%s threads=%s go=%s\\n" "$VITEST_MAX_FORKS" "$VITEST_MAX_THREADS" "$GOMAXPROCS"',
    node: 'case "${1##*/}" in ci-resource-budget.mjs) printf "%s\\n" "$TEST_RESOURCE_BUDGET" ;; measure-ci.mjs) printf "measured=%s\\n" "$2"; shift 3; exec "$@" ;; *) exec "$TEST_NODE" "$@" ;; esac',
  }
  for (const [name, source] of Object.entries(scripts)) writeFileSync(join(bin, name), '#!/bin/bash\n'+source+'\n', { mode: 0o755 })
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('BUILD_') && !['NODE_OPTIONS', 'GOMAXPROCS'].includes(key)))
  const execute = (changes = {}, args = ['run', 'test']) => spawnSync('/bin/bash', [wrapper, 'turbo', ...args], {
    cwd: root, encoding: 'utf8', timeout: 5000,
    env: { ...env, PATH: bin+':'+process.env.PATH, TEST_BIN: bin, TEST_NODE: process.execPath, TEST_RESOURCE_BUDGET: '4 3 8 1', TEST_AFFINITY: '16-19', TURBO_CACHE_DIR: cache, BUILD_LOCK_FILE: join(root, 'job.lock'), BUILD_MAX_CONCURRENCY: '2', BUILD_SCHED_IDLE: '0', ...changes },
  })
  try { run({ execute, root, cache }) } finally { rmSync(root, { recursive: true, force: true }) }
}

test('bounded task concurrency uses inherited CPU identifiers rather than CPU zero', () => fixture(({ execute }) => {
  const result = execute()
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /selected=16,17/)
  assert.match(result.stdout, /executed=run test --concurrency=2/)
  assert.match(result.stdout, /forks=2 threads=2 go=2/)
  assert.doesNotMatch(result.stdout, /forbidden-systemd/)
}))

test('disjoint affinity ranges are selected without including unavailable CPUs', () => fixture(({ execute }) => {
  const result = execute({ TEST_AFFINITY: '16,20-22' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /selected=16,20/)
}))

test('invalid concurrency or insufficient affinity refuses before invoking the task', () => fixture(({ execute }) => {
  for (const value of ['0', '-1', 'abc', '1.5', '9999999']) {
    const result = execute({ BUILD_MAX_CONCURRENCY: value })
    assert.equal(result.status, 2)
    assert.doesNotMatch(result.stdout, /executed=/)
  }
  const result = execute({ TEST_AFFINITY: '16' })
  assert.equal(result.status, 2)
  assert.doesNotMatch(result.stdout, /executed=/)
}))

test('a job-private lock does not create a global cache lock', () => fixture(({ execute, root, cache }) => {
  const result = execute()
  assert.equal(result.status, 0, result.stderr)
  assert.ok(existsSync(join(root, 'job.lock')))
  assert.ok(!existsSync(join(cache, '.platform-build.lock')))
}))

test('local default lock and explicitly lower task concurrency remain compatible', () => fixture(({ execute, cache }) => {
  const result = execute({ BUILD_LOCK_FILE: '' }, ['run', 'test', '--concurrency=1'])
  assert.equal(result.status, 0, result.stderr)
  assert.ok(existsSync(join(cache, '.platform-build.lock')))
  assert.match(result.stdout, /executed=run test --concurrency=1/)
  assert.doesNotMatch(result.stdout, /--concurrency=2/)
}))


test('local I/O remains idle by default', () => fixture(({ execute }) => {
  const result = execute()
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /io=-c 3 /)
  assert.doesNotMatch(result.stdout, /io=-c 2/)
}))

test('CI may select lowest best-effort I/O without bypassing concurrency, affinity or locking', () => fixture(({ execute, root }) => {
  const result = execute({ BUILD_IO_CLASS: 'best-effort' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /io=-c 2 -n 7 /)
  assert.match(result.stdout, /selected=16,17/)
  assert.match(result.stdout, /executed=run test --concurrency=2/)
  assert.match(result.stdout, /forks=2 threads=2 go=2/)
  assert.ok(existsSync(join(root, 'job.lock')))
}))

test('invalid I/O classes cannot start a task or request elevated priority', () => fixture(({ execute }) => {
  for (const value of ['realtime', 'none', '1', '2', '3', '', 'best-effort -n 0']) {
    const result = execute({ BUILD_IO_CLASS: value })
    assert.equal(result.status, 2, value)
    assert.doesNotMatch(result.stdout, /executed=/)
  }
}))

test('verified quota keeps inherited affinity and separates CPU capacity from outer task count', () => fixture(({ execute }) => {
  const result = execute({ BUILD_RESOURCE_AWARE: '1', BUILD_MAX_CONCURRENCY: '', TEST_AFFINITY: '16-23' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /executed=run test --concurrency=3/)
  assert.match(result.stdout, /measured=turbo:test/)
  assert.doesNotMatch(result.stdout, /selected=/)
  assert.match(result.stderr, /total=8 .*limit=4 concurrency=3 heap=2048MiB/)
  assert.match(result.stdout, /go=2/)
}))

test('unknown or unlimited quota keeps a conservative inherited-affinity subset', () => fixture(({ execute }) => {
  const result = execute({ BUILD_RESOURCE_AWARE: '1', TEST_RESOURCE_BUDGET: '2 2 4 0' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /selected=16,17/)
  assert.match(result.stdout, /executed=run test --concurrency=2/)
}))

test('an unknown affinity cannot exceed an independently lower nproc result', () => fixture(({ execute }) => {
  const result = execute({ BUILD_RESOURCE_AWARE: '1', TEST_RESOURCE_BUDGET: '2 2 0 0', TEST_NPROC: '1' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /executed=run test --concurrency=1/)
  assert.match(result.stderr, /total=1 .*limit=1 concurrency=1/)
}))

test('resource-aware argument handling preserves lower caps and arguments after the separator', () => fixture(({ execute }) => {
  const env = { BUILD_RESOURCE_AWARE: '1' }
  for (const args of [['run', 'test', '--concurrency', '1'], ['run', 'test', '--concurrency=1']]) {
    const result = execute(env, args)
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /executed=run test --concurrency=1/)
  }
  const high = execute(env, ['run', 'test', '--concurrency=99'])
  assert.equal(high.status, 0, high.stderr)
  assert.match(high.stdout, /executed=run test --concurrency=3/)
  const after = execute(env, ['run', 'test', '--', '--concurrency=99', 'two words'])
  assert.equal(after.status, 0, after.stderr)
  assert.match(after.stdout, /executed=run test --concurrency=3 -- --concurrency=99 two words/)
  for (const args of [['run', 'test', '--concurrency'], ['run', 'test', '--concurrency=0'], ['run', 'test', '--concurrency=50%']]) {
    const result = execute(env, args)
    assert.equal(result.status, 2)
    assert.doesNotMatch(result.stdout, /executed=/)
  }
}))
