import assert from 'node:assert/strict'
import test from 'node:test'
import { spawn, execFileSync } from 'node:child_process'
import { once, EventEmitter } from 'node:events'
import { readlinkSync, readFileSync } from 'node:fs'
import { postgresCommand, stopPostgres, trackPostgresPool } from './process.js'

test('local executable and argv remain literal and copied', () => {
  const args = ['-D', '/tmp/path with spaces', '-c', 'listen_addresses=']
  const command = postgresCommand('/known/postgres', args, { CI: '' })
  assert.deepEqual(command, { file: '/known/postgres', args })
  args[0] = 'changed'
  assert.equal(command.args[0], '-D')
})
test('Linux CI uses same-user IPC isolation without a shell or root remapping', { skip: process.platform !== 'linux' }, () => {
  const command = postgresCommand('/known/postgres', ['-D', '/tmp/example'], { CI: 'true' })
  assert.deepEqual(command, { file: 'unshare', args: ['--map-current-user', '--ipc', '--', '/known/postgres', '-D', '/tmp/example'] })
})
test('actual CI command retains UID and has a distinct real IPC namespace', { skip: process.platform !== 'linux' || !['true', '1'].includes(process.env.CI) }, () => {
  const command = postgresCommand(process.execPath, ['-e', "console.log(JSON.stringify({uid:process.getuid(),gid:process.getgid(),ipc:require('fs').readlinkSync('/proc/self/ns/ipc')}))"], process.env)
  const result = JSON.parse(execFileSync(command.file, command.args, { encoding: 'utf8' }))
  assert.equal(result.uid, process.getuid()); assert.equal(result.gid, process.getgid())
  assert.notEqual(result.ipc, readlinkSync('/proc/self/ns/ipc'))
})
test('fast shutdown is awaited, repeatable and does not signal an exited child', async () => {
  const child = spawn(process.execPath, ['-e', "process.on('SIGINT',()=>{console.log('fast-stop');process.exit(0)});console.log('ready');setInterval(()=>{},1000)"], { stdio: ['ignore', 'pipe', 'pipe'] })
  await once(child.stdout, 'data')
  await Promise.all([stopPostgres(child), stopPostgres(child)])
  assert.equal(child.exitCode, 0)
  assert.equal(child.signalCode, null)
  await stopPostgres(child)
})
test('an already completed child is not treated as a running postmaster', async () => {
  const child = spawn(process.execPath, ['-e', 'process.exit(0)'])
  await once(child, 'close')
  await stopPostgres(child)
  assert.equal(child.exitCode, 0)
})

test('forced termination is a rejected teardown and all later timer signals stop', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const child = new EventEmitter()
  child.pid = 12345; child.exitCode = null; child.signalCode = null
  const signals = []
  child.kill = signal => {
    signals.push(signal)
    if (signal === 'SIGKILL') { child.signalCode = signal; child.emit('close', null, signal) }
    return true
  }
  const pending = assert.rejects(stopPostgres(child), /PG_TEST_FORCED_SHUTDOWN/)
  assert.deepEqual(signals, ['SIGINT'])
  context.mock.timers.tick(5000)
  assert.deepEqual(signals, ['SIGINT', 'SIGQUIT'])
  context.mock.timers.tick(5000)
  await pending
  await assert.rejects(stopPostgres(child), /PG_TEST_FORCED_SHUTDOWN/)
  context.mock.timers.tick(50000)
  assert.deepEqual(signals, ['SIGINT', 'SIGQUIT', 'SIGKILL'])
})

test('command selection rejects malformed executable and sparse argument data', () => {
  assert.throws(() => postgresCommand('', []), /PG_TEST_COMMAND_INVALID/)
  assert.throws(() => postgresCommand('/known/postgres', ['bad\0arg']), /PG_TEST_COMMAND_INVALID/)
  assert.throws(() => postgresCommand('/known/postgres', new Array(1)), /PG_TEST_COMMAND_INVALID/)
})

test('an exit followed by delayed close still shares the in-flight shutdown result', async () => {
  const child = new EventEmitter()
  child.pid = 12345; child.exitCode = null; child.signalCode = null
  const signals = []
  child.kill = signal => { signals.push(signal); child.exitCode = 0; child.emit('exit', 0, null); return true }
  const pending = stopPostgres(child)
  let settled = false
  pending.then(() => { settled = true })
  assert.equal(stopPostgres(child), pending)
  await Promise.resolve()
  assert.equal(settled, false)
  child.emit('close', 0, null)
  await pending
  assert.deepEqual(signals, ['SIGINT'])
})

test('failed signaling rejects once without later timers or leaked listeners', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const child = new EventEmitter()
  child.pid = 12345; child.exitCode = null; child.signalCode = null
  let signals = 0
  child.kill = () => { signals++; return false }
  await assert.rejects(stopPostgres(child), /PG_TEST_SHUTDOWN_FAILED/)
  await assert.rejects(stopPostgres(child), /PG_TEST_SHUTDOWN_FAILED/)
  context.mock.timers.tick(20000)
  assert.equal(signals, 1)
  assert.equal(child.listenerCount('close'), 0)
  assert.equal(child.listenerCount('error'), 0)
})

test('owned spawn errors reject teardown without another signal', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const child = new EventEmitter()
  child.pid = 12345; child.exitCode = null; child.signalCode = null
  let signals = 0
  child.kill = () => { signals++; return true }
  const rejected = assert.rejects(stopPostgres(child), /PG_TEST_SHUTDOWN_FAILED/)
  child.emit('error', new Error('fixture child failure'))
  await rejected
  context.mock.timers.tick(20000)
  assert.equal(signals, 1)
})

test('every owned PostgreSQL harness uses isolated commands and awaited normal teardown', () => {
  const packages = ['commerce-checkout','commerce-fulfillment','commerce-inventory','commerce-orders','commerce-promotions',
    'content','fields','i18n-content','i18n-translator','menus']
  const files = packages.map(name => `packages/${name}/src/pg-harness.ts`)
  files.push('tools/native-financial-proof-db.mjs', 'tools/smoke.mjs',
    'packages/metering/src/reserve.integration.test.ts', 'packages/inventory/src/internal/pg-harness.ts')
  for (const file of files) {
    const source = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')
    assert.match(source, /postgresCommand\(/, file)
    assert.match(source, /await stopPostgres\(/, file)
    assert.match(source, /trackPostgresPool\(/, file)
    assert.doesNotMatch(source, /spawn\(\s*postgresBin\s*,/, file)
    assert.doesNotMatch(source, /\.kill\(['"]SIGKILL['"]\)/, file)
  }
})

test('pool end cannot complete teardown before every actual connection closes', async () => {
  const pool = new EventEmitter()
  pool.totalCount = 0
  let ends = 0
  pool.end = async () => { ends++; pool.totalCount = 0 }
  const close = trackPostgresPool(pool)
  const first = {}, second = {}
  pool.emit('connect', first); pool.emit('connect', second); pool.totalCount = 2
  const pending = close()
  assert.equal(close(), pending)
  assert.equal(trackPostgresPool(pool), close)
  let finished = false
  pending.then(() => { finished = true })
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
  assert.equal(finished, false)
  pool.emit('remove', first)
  await Promise.resolve()
  assert.equal(finished, false)
  pool.emit('remove', second)
  await pending
  await close()
  assert.equal(ends, 1)
  assert.equal(pool.listenerCount('remove'), 0)
  assert.equal(pool.listenerCount('connect'), 0)
})

test('already removed connections and an empty pool close without fictitious waits', async () => {
  const pool = new EventEmitter()
  pool.totalCount = 0
  pool.end = async () => undefined
  const close = trackPostgresPool(pool), client = {}
  pool.emit('connect', client); pool.emit('remove', client)
  await close()
  assert.throws(() => trackPostgresPool({ ...pool, totalCount: 1 }), /PG_TEST_POOL_TRACKING_REQUIRED_BEFORE_USE/)
})

test('pool termination failure remains rejected on replay', async () => {
  const pool = new EventEmitter()
  pool.totalCount = 0
  pool.end = async () => { throw new Error('fixture close failure') }
  const close = trackPostgresPool(pool)
  await assert.rejects(close(), /PG_TEST_POOL_SHUTDOWN_FAILED/)
  await assert.rejects(close(), /PG_TEST_POOL_SHUTDOWN_FAILED/)
  assert.equal(pool.listenerCount('remove'), 0)
})

test('pool sockets which never close fail bounded cleanup instead of false success', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const pool = new EventEmitter()
  pool.totalCount = 0
  pool.end = async () => undefined
  const close = trackPostgresPool(pool)
  pool.emit('connect', {})
  const failed = assert.rejects(close(), /PG_TEST_POOL_DID_NOT_CLOSE/)
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
  context.mock.timers.tick(5000)
  await failed
  assert.equal(pool.listenerCount('remove'), 0)
})

test('pool close timeout identifies checked-out work without exposing connection objects', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const pool = new EventEmitter()
  pool.totalCount = 0; pool.idleCount = 0; pool.waitingCount = 0
  pool.end = () => new Promise(() => {})
  const close = trackPostgresPool(pool)
  pool.emit('connect', { password: 'must-not-leak' }); pool.totalCount = 1; pool.waitingCount = 2
  const rejected = assert.rejects(close(), error => {
    assert.equal(error.message, 'PG_TEST_POOL_DID_NOT_CLOSE')
    assert.deepEqual(error.lifecycle, { trackedConnections: 1, poolTotal: 1, poolIdle: 0, poolWaiting: 2, endResolved: false })
    assert.equal(Object.isFrozen(error.lifecycle), true)
    assert.ok(!JSON.stringify(error).includes('must-not-leak'))
    return true
  })
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
  context.mock.timers.tick(5000)
  await rejected
  assert.equal(pool.listenerCount('remove'), 0)
})
test('pool close timeout distinguishes a removed but not yet closed socket', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const pool = new EventEmitter()
  pool.totalCount = 0; pool.idleCount = 0; pool.waitingCount = 0
  pool.end = async () => { pool.totalCount = 0 }
  const close = trackPostgresPool(pool)
  pool.emit('connect', {}); pool.totalCount = 1
  const rejected = assert.rejects(close(), error => {
    assert.equal(error.message, 'PG_TEST_POOL_DID_NOT_CLOSE')
    assert.deepEqual(error.lifecycle, { trackedConnections: 1, poolTotal: 0, poolIdle: 0, poolWaiting: 0, endResolved: true })
    return true
  })
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
  context.mock.timers.tick(5000)
  await rejected
  assert.equal(pool.listenerCount('connect'), 0)
})


test('secondary concurrency pools close through the original tracked barrier before their owned server', () => {
  const files = ['packages/commerce-checkout/src/secaudit.test.ts',
    'packages/commerce-orders/src/create-order.concurrency.test.ts',
    'packages/commerce-fulfillment/src/voucher/redeem.test.ts',
    'packages/commerce-fulfillment/src/voucher/issue.test.ts',
    'packages/commerce-fulfillment/src/digital/grant.test.ts']
  for (const file of files) {
    const source = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')
    assert.match(source, /poolB = new pg\.Pool\([^\n]+\)\s+closePoolB = trackPostgresPool\(poolB\)/, file)
    assert.ok(source.indexOf('stop = pgResult.stop') < source.indexOf('poolB = new pg.Pool'), file)
    assert.match(source, /try \{ await closePoolB\?\.\(\) \}\s+finally \{ await stop\?\.\(\) \}/, file)
    assert.doesNotMatch(source, /poolB\?\.end\(/, file)
  }
})
