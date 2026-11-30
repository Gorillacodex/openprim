import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inspectResources, parseAffinity, sampleCounters, selectBudget } from './ci-resource-budget.mjs'

const GIB = 1024 ** 3
function fixture({ version = 2, cpus = '0-7', cpu = '400000 100000', memory = String(8 * GIB), high = 'max', path = '/pod/job', root = '/', changes = {} } = {}) {
  const files = {
    '/proc/self/status': `Name:\ttest\nCpus_allowed_list:\t${cpus}\n`,
    '/proc/self/cgroup': version === 2 ? `0::${path}\n` : `2:cpu,cpuacct:${path}\n3:memory:${path}\n`,
    '/proc/self/mountinfo': version === 2 ? `1 0 0:1 ${root} /sys/fs/cgroup rw - cgroup2 cgroup rw\n` : `1 0 0:1 ${root} /sys/fs/cgroup/cpu rw - cgroup cgroup rw,cpu,cpuacct\n2 0 0:2 ${root} /sys/fs/cgroup/memory rw - cgroup cgroup rw,memory\n`,
  }
  const child = path.slice(root === '/' ? 0 : root.length)
  const ancestors = [child]
  while (ancestors.at(-1) !== '') ancestors.push(ancestors.at(-1).slice(0, ancestors.at(-1).lastIndexOf('/')))
  for (const suffix of ancestors) {
    if (version === 2) {
      const base = `/sys/fs/cgroup${suffix}`
      files[`${base}/cpu.max`] = suffix === child ? cpu : 'max 100000'
      files[`${base}/memory.max`] = suffix === child ? memory : 'max'
      files[`${base}/memory.high`] = suffix === child ? high : 'max'
    } else {
      const [quota, period] = cpu.split(' ')
      files[`/sys/fs/cgroup/cpu${suffix}/cpu.cfs_quota_us`] = suffix === child && quota !== 'max' ? quota : '-1'
      files[`/sys/fs/cgroup/cpu${suffix}/cpu.cfs_period_us`] = period
      files[`/sys/fs/cgroup/memory${suffix}/memory.limit_in_bytes`] = suffix === child && memory !== 'max' ? memory : '9223372036854771712'
      files[`/sys/fs/cgroup/memory${suffix}/memory.soft_limit_in_bytes`] = suffix === child && high !== 'max' ? high : '9223372036854771712'
    }
  }
  Object.assign(files, changes)
  const read = path => { if (typeof files[path] !== 'string') throw new Error('missing fixture'); return files[path] }
  return { read, resources: inspectResources(read) }
}

test('verified v2 four CPU/eight GiB permits three outer tasks with a two GiB reserve', () => {
  const { resources } = fixture()
  const budget = selectBudget(resources)
  assert.equal(budget.cpu, 4)
  assert.equal(budget.concurrency, 3)
  assert.equal(budget.heapMiB, 2048)
  assert.equal(budget.reserveBytes, 2 * GIB)
  assert.equal(budget.preserveAffinity, true)
  assert.equal(budget.fallback, null)
})

test('v1 limits and unlimited sentinel preserve the same bounded policy', () => {
  const { resources } = fixture({ version: 1 })
  assert.equal(resources.cpuKnown, true)
  assert.equal(resources.memoryKnown, true)
  assert.equal(selectBudget(resources).concurrency, 3)
  const unlimited = selectBudget(fixture({ version: 1, cpu: 'max 100000', memory: 'max' }).resources)
  assert.equal(unlimited.cpu, 4)
  assert.equal(unlimited.concurrency, 2)
  assert.equal(unlimited.preserveAffinity, false)
  assert.equal(unlimited.fallback, 'unbounded-memory')
})

test('all-unlimited memory falls back without losing tighter CPU or caller caps', () => {
  for (const version of [1, 2]) {
    const { resources } = fixture({ version, memory: 'max' })
    assert.equal(resources.memoryKnown, true)
    assert.equal(resources.memoryBytes, null)
    const budget = selectBudget(resources)
    assert.equal(budget.concurrency, 2)
    assert.equal(budget.fallback, 'unbounded-memory')
    assert.equal(selectBudget(resources, { cap: '1' }).concurrency, 1)
    assert.equal(selectBudget(fixture({ version, memory: 'max', cpu: '100000 100000' }).resources).concurrency, 1)
    assert.equal(selectBudget(fixture({ version, memory: 'max', high: String(8 * GIB) }).resources).concurrency, 3)
  }
  const finiteAncestor = fixture({ memory: 'max', changes: { '/sys/fs/cgroup/pod/memory.max': String(4 * GIB) } }).resources
  assert.equal(selectBudget(finiteAncestor).concurrency, 1)
  assert.equal(selectBudget(finiteAncestor).fallback, null)
})

test('quota floors use exact BigInt division and unsafe diagnostics retain tighter bounds', () => {
  for (const version of [1, 2]) {
    const safe = selectBudget(fixture({ version, cpu: '9007199254740991 3002399751580331' }).resources)
    assert.equal(safe.cpuQuotaFloor, 2)
    assert.equal(safe.cpu, 2)
    assert.equal(safe.fallback, null)
    // Number conversion rounds this numerator up, making the ratio exactly 2.
    const unsafe = selectBudget(fixture({ version, cpu: '18014398509481983 9007199254740992' }).resources)
    assert.equal(unsafe.cpuQuotaFloor, 1)
    assert.equal(unsafe.cpu, 1)
    assert.equal(unsafe.concurrency, 1)
    assert.equal(unsafe.cpuQuota, null)
    assert.equal(unsafe.fallback, 'cpu-limit-unavailable')
    assert.equal(unsafe.preserveAffinity, true)
  }
  const tighterAncestor = fixture({ cpu: '36028797018963967 9007199254740992', changes: { '/sys/fs/cgroup/pod/cpu.max': '100000 100000' } }).resources
  assert.equal(selectBudget(tighterAncestor).concurrency, 1)
})

test('fractional quotas and sparse affinity bound task slots without assuming CPU zero', () => {
  assert.deepEqual(parseAffinity('Cpus_allowed_list:\t16,20-22\n'), [16, 20, 21, 22])
  const budget = selectBudget(fixture({ cpu: '250000 100000', cpus: '16,20-22' }).resources)
  assert.equal(budget.cpuQuota, 2.5)
  assert.equal(budget.cpu, 2)
  assert.equal(budget.concurrency, 2)
  assert.equal(selectBudget(fixture({ cpu: '50000 100000' }).resources).concurrency, 1)
  assert.equal(selectBudget(fixture({ cpus: '19' }).resources).concurrency, 1)
  for (const cpus of ['', '1-0', '0,0', '1,2-', '0-65536']) assert.throws(() => parseAffinity(`Cpus_allowed_list:\t${cpus}\n`))
})

test('visible tighter ancestors and memory.high reduce admission', () => {
  const { resources } = fixture({ changes: { '/sys/fs/cgroup/pod/cpu.max': '100000 100000', '/sys/fs/cgroup/pod/memory.max': String(6 * GIB) } })
  assert.equal(resources.cpuQuota, 1)
  assert.equal(resources.memoryBytes, 6 * GIB)
  assert.equal(selectBudget(resources).concurrency, 1)
  assert.equal(selectBudget(fixture({ high: String(6 * GIB) }).resources).concurrency, 2)
  assert.equal(selectBudget(fixture({ version: 1, high: String(4 * GIB) }).resources).concurrency, 1)
})

test('a cgroup mount root is respected and traversal paths cannot become evidence', () => {
  const { resources } = fixture({ root: '/pod' })
  assert.equal(resources.cpuKnown, true)
  assert.equal(resources.memoryKnown, true)
  assert.equal(selectBudget(resources).concurrency, 3)
  const unknown = fixture({ changes: { '/proc/self/cgroup': '0::/pod/../escape\n' } }).resources
  assert.equal(selectBudget(unknown).concurrency, 2)
  assert.equal(selectBudget(unknown).preserveAffinity, false)
})

test('unlimited or excessive quotas do not pretend to enforce the declared four CPU ceiling', () => {
  for (const cpu of ['max 100000', '800000 100000']) {
    const budget = selectBudget(fixture({ cpu, memory: String(16 * GIB) }).resources)
    assert.equal(budget.cpu, 4)
    assert.equal(budget.concurrency, 3)
    assert.equal(budget.preserveAffinity, false)
    assert.equal(budget.memoryBytes, 16 * GIB)
    assert.equal(budget.memoryCeilingBytes, 8 * GIB)
  }
  const budget = selectBudget(fixture({ cpu: '800000 100000', changes: { '/sys/fs/cgroup/pod/cpu.max': '400000 100000' } }).resources)
  assert.equal(budget.preserveAffinity, true)
})

test('missing or malformed evidence never widens two tasks and retains independent tighter bounds', () => {
  for (const changes of [
    { '/proc/self/cgroup': undefined },
    { '/proc/self/mountinfo': 'invalid' },
    { '/sys/fs/cgroup/pod/job/cpu.max': 'garbage' },
    { '/sys/fs/cgroup/pod/job/cpu.max': 'max 0' },
    { '/sys/fs/cgroup/pod/job/memory.max': '8G' },
    { '/sys/fs/cgroup/pod/memory.high': undefined },
    { '/proc/self/status': 'Name: missing affinity' },
  ]) {
    const budget = selectBudget(fixture({ changes }).resources)
    assert.equal(budget.concurrency, 2, JSON.stringify(changes))
    assert.ok(budget.fallback)
  }
  assert.equal(selectBudget(fixture({ memory: String(4 * GIB), changes: { '/sys/fs/cgroup/pod/job/cpu.max': 'garbage' } }).resources).concurrency, 1)
  assert.equal(selectBudget(fixture({ cpu: '100000 100000', changes: { '/sys/fs/cgroup/pod/job/memory.high': undefined } }).resources).concurrency, 1)
})

test('known insufficient memory refuses heavy work instead of increasing capacity', () => {
  for (const memory of ['0', String(3 * GIB), String(4 * GIB - 1)]) {
    assert.throws(() => selectBudget(fixture({ memory }).resources), /cannot support/)
  }
})

test('explicit lower caps win while invalid caps and unreviewed heaps fail closed', () => {
  const { resources } = fixture()
  assert.equal(selectBudget(resources, { cap: '1' }).concurrency, 1)
  assert.equal(selectBudget(resources, { cap: '2' }).concurrency, 2)
  assert.equal(selectBudget(resources, { cap: '100' }).concurrency, 3)
  for (const cap of ['0', '-1', '50%', 'Infinity', '9999999', '2\n']) assert.throws(() => selectBudget(resources, { cap }))
  assert.throws(() => selectBudget(resources, { heap: '4096' }), /reviewed/)
})

test('telemetry is a fixed nonsecret counter allowlist and unavailable data remains null', () => {
  const { resources, read } = fixture({ changes: {
    '/sys/fs/cgroup/pod/job/memory.current': '100',
    '/sys/fs/cgroup/pod/job/memory.peak': '200',
    '/sys/fs/cgroup/pod/job/memory.events': 'high 1\nmax 2\noom 0\noom_kill 0\nsecret ignored',
    '/sys/fs/cgroup/pod/job/cpu.stat': 'usage_usec 400\nnr_periods 4\nnr_throttled 1\nthrottled_usec 20',
  } })
  assert.deepEqual(sampleCounters(resources, read), { memoryCurrentBytes: '100', memoryPeakBytes: '200', memoryHighEvents: '1', memoryMaxEvents: '2', oomEvents: '0', oomKillEvents: '0', cpuUsageUsec: '400', cpuPeriods: '4', cpuThrottledPeriods: '1', cpuThrottledUsec: '20' })
  assert.equal(sampleCounters(fixture().resources, fixture().read).memoryPeakBytes, null)
})
