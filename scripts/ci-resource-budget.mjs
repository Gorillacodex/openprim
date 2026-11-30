import { readFileSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const MIB = 1024 ** 2
const MEMORY_CEILING = 8192 * MIB
const MEMORY_RESERVE = 2048 * MIB
const readText = path => readFileSync(path, 'utf8')

function integer(value) {
  if (!/^(0|[1-9][0-9]*)$/.test(value)) throw new Error('invalid integer')
  return BigInt(value)
}

export function positiveCap(value) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,5}$/.test(value)) throw new Error('Invalid positive task cap')
  return Number(value)
}

export function parseAffinity(source) {
  const rows = source.match(/^Cpus_allowed_list:\s*([^\r\n]+)$/gm)
  if (rows?.length !== 1) throw new Error('unknown affinity')
  const cpus = new Set()
  for (const range of rows[0].split(':')[1].trim().split(',')) {
    if (!/^\d+(?:-\d+)?$/.test(range)) throw new Error('invalid affinity')
    const [start, end = start] = range.split('-').map(Number)
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end < start || end > 65535) throw new Error('invalid affinity')
    for (let cpu = start; cpu <= end; cpu++) {
      if (cpus.has(cpu)) throw new Error('duplicate affinity')
      cpus.add(cpu)
    }
  }
  if (!cpus.size) throw new Error('empty affinity')
  return [...cpus].sort((a, b) => a - b)
}

function mountPath(value) {
  const path = value.replace(/\\(040|011|012|134)/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)))
  if (!isAbsolute(path) || /[\0\r\n]/.test(path) || resolve(path) !== path) throw new Error('invalid cgroup path')
  return path
}

function beneath(path, root) {
  const rel = relative(root, path)
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
}

function hierarchy(cgroups, mounts, controller) {
  const candidates = []
  for (const row of cgroups.trim().split('\n')) {
    const match = /^(\d+):([^:]*):(.*)$/.exec(row)
    if (!match) throw new Error('invalid cgroup membership')
    const version = match[1] === '0' && match[2] === '' ? 2 : 1
    if (version === 1 && !match[2].split(',').includes(controller)) continue
    const member = mountPath(match[3])
    for (const line of mounts.trim().split('\n')) {
      const [left, right, extra] = line.split(' - ')
      if (!right || extra) throw new Error('invalid mount record')
      const fields = left.split(' '), tail = right.split(' ')
      if (tail[0] !== (version === 2 ? 'cgroup2' : 'cgroup')) continue
      if (version === 1 && !tail[2]?.split(',').includes(controller)) continue
      const root = mountPath(fields[3]), mount = mountPath(fields[4])
      if (!beneath(member, root)) continue
      const directory = resolve(mount, relative(root, member))
      if (!beneath(directory, mount)) throw new Error('escaped cgroup mount')
      candidates.push({ version, directory, mount })
    }
  }
  if (candidates.length !== 1) throw new Error('unknown or ambiguous cgroup hierarchy')
  return candidates[0]
}

function ancestors({ directory, mount }) {
  const result = []
  for (let path = directory; ; path = dirname(path)) {
    result.push(path)
    if (path === mount) return result
    if (result.length >= 128 || !beneath(dirname(path), mount)) throw new Error('invalid cgroup ancestry')
  }
}

function memoryValue(text, version, soft = false) {
  const value = text.trim()
  if (version === 2 && value === 'max') return null
  const bytes = integer(value)
  // v1 uses page-rounded LONG_MAX for its unlimited sentinel; a zero soft
  // limit means no soft reservation. Neither is a zero-byte execution cap.
  if (version === 1 && (bytes >= 0x7ffffffffffff000n || (soft && bytes === 0n))) return null
  if (bytes > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('unrepresentable memory limit')
  return Number(bytes)
}

export function inspectResources(read = readText) {
  const result = { affinity: null, cpuQuota: null, cpuQuotaFloor: null, quotaEnforcesCeiling: false, memoryBytes: null, cpuKnown: true, memoryKnown: true, reasons: [], cpu: null, memory: null }
  const issue = (kind, reason) => { result[`${kind}Known`] = false; if (!result.reasons.includes(reason)) result.reasons.push(reason) }
  try { result.affinity = parseAffinity(read('/proc/self/status')) } catch { issue('cpu', 'affinity-unavailable') }
  let memberships, mounts
  try { memberships = read('/proc/self/cgroup'); mounts = read('/proc/self/mountinfo') } catch {
    issue('cpu', 'cgroup-layout-unavailable'); issue('memory', 'cgroup-layout-unavailable'); return result
  }
  for (const kind of ['cpu', 'memory']) {
    let paths
    try { result[kind] = hierarchy(memberships, mounts, kind); paths = ancestors(result[kind]) } catch {
      issue(kind, `${kind}-hierarchy-unavailable`); continue
    }
    for (const path of paths) {
      if (kind === 'cpu') {
        try {
          let quota, period
          if (result.cpu.version === 2) {
            const fields = read(`${path}/cpu.max`).trim().split(/\s+/)
            if (fields.length !== 2) throw new Error('invalid quota')
            period = integer(fields[1]); quota = fields[0] === 'max' ? null : integer(fields[0])
          } else {
            const value = read(`${path}/cpu.cfs_quota_us`).trim()
            quota = value === '-1' ? null : integer(value)
            period = integer(read(`${path}/cpu.cfs_period_us`).trim())
          }
          if (period <= 0n || (quota !== null && quota <= 0n)) throw new Error('invalid quota')
          if (quota !== null) {
            // Admission uses exact integer division, never a rounded ratio.
            // Clamp before conversion so even very large finite integers cannot
            // promote a below-integer quota or overflow the declared ceiling.
            const whole = quota / period
            const floor = Number(whole > 4n ? 4n : whole)
            result.cpuQuotaFloor = Math.min(result.cpuQuotaFloor ?? floor, floor)
            if (quota <= 4n * period) result.quotaEnforcesCeiling = true
            // The ratio is diagnostic only. Refuse unsafe conversion and keep
            // the independently established exact bound in fallback mode.
            if (quota > BigInt(Number.MAX_SAFE_INTEGER) || period > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('unrepresentable quota')
            const value = Number(quota) / Number(period)
            if (!Number.isFinite(value) || value <= 0) throw new Error('invalid quota')
            result.cpuQuota = Math.min(result.cpuQuota ?? value, value)
          }
        } catch { issue(kind, 'cpu-limit-unavailable') }
      } else {
        const files = result.memory.version === 2 ? ['memory.max', 'memory.high'] : ['memory.limit_in_bytes', 'memory.soft_limit_in_bytes']
        for (const [index, file] of files.entries()) {
          try {
            const value = memoryValue(read(`${path}/${file}`), result.memory.version, index === 1)
            if (value !== null) result.memoryBytes = Math.min(result.memoryBytes ?? value, value)
          } catch { issue(kind, 'memory-limit-unavailable') }
        }
      }
    }
  }
  return result
}

export function selectBudget(resources, { cap, heap = '2048' } = {}) {
  if (heap !== '2048') throw new Error('Resource-aware CI requires the reviewed 2048 MiB Node heap')
  const explicit = cap === undefined || cap === '' ? 3 : positiveCap(cap)
  const cpu = Math.min(resources.cpuKnown ? 4 : 2, resources.affinity?.length ?? 2, Math.max(1, resources.cpuQuotaFloor ?? 4))
  const memory = Math.min(MEMORY_CEILING, resources.memoryBytes ?? MEMORY_CEILING)
  const slots = Math.floor((memory - MEMORY_RESERVE) / (Number(heap) * MIB))
  if (slots < 1) throw new Error('CI memory limit cannot support one heap slot plus the 2048 MiB reserve')
  const finiteMemory = resources.memoryBytes !== null
  const known = resources.cpuKnown && resources.memoryKnown && finiteMemory
  const reasons = [...resources.reasons]
  if (resources.memoryKnown && !finiteMemory) reasons.push('unbounded-memory')
  return { cpu, concurrency: Math.min(cpu, slots, known ? 3 : 2, explicit), heapMiB: Number(heap), preserveAffinity: resources.quotaEnforcesCeiling && resources.affinity !== null, affinityCount: resources.affinity?.length ?? null, cpuQuota: resources.cpuQuota, cpuQuotaFloor: resources.cpuQuotaFloor, memoryBytes: resources.memoryBytes, cpuCeiling: 4, memoryCeilingBytes: MEMORY_CEILING, reserveBytes: MEMORY_RESERVE, fallback: known ? null : reasons.join(',') }
}

export function sampleCounters(resources, read = readText) {
  const result = {}
  const numeric = (key, path) => { try { const n = integer(read(path).trim()); result[key] = n.toString() } catch { result[key] = null } }
  const fields = (path, keys) => {
    let values
    try { values = new Map(read(path).trim().split('\n').map(line => line.trim().split(/\s+/))) } catch { values = new Map() }
    for (const [source, target] of Object.entries(keys)) {
      try { result[target] = integer(values.get(source)).toString() } catch { result[target] = null }
    }
  }
  if (resources.memory) {
    const { version, directory } = resources.memory
    numeric('memoryCurrentBytes', `${directory}/${version === 2 ? 'memory.current' : 'memory.usage_in_bytes'}`)
    numeric('memoryPeakBytes', `${directory}/${version === 2 ? 'memory.peak' : 'memory.max_usage_in_bytes'}`)
    if (version === 2) fields(`${directory}/memory.events`, { high: 'memoryHighEvents', max: 'memoryMaxEvents', oom: 'oomEvents', oom_kill: 'oomKillEvents' })
    else numeric('memoryFailCount', `${directory}/memory.failcnt`)
  }
  if (resources.cpu) fields(`${resources.cpu.directory}/cpu.stat`, resources.cpu.version === 2 ? { usage_usec: 'cpuUsageUsec', nr_periods: 'cpuPeriods', nr_throttled: 'cpuThrottledPeriods', throttled_usec: 'cpuThrottledUsec' } : { nr_periods: 'cpuPeriods', nr_throttled: 'cpuThrottledPeriods', throttled_time: 'cpuThrottledNanoseconds' })
  return result
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3 || process.argv[2] !== '--shell') throw new Error('Expected --shell')
    const budget = selectBudget(inspectResources(), { cap: process.env.BUILD_MAX_CONCURRENCY, heap: process.env.BUILD_NODE_HEAP ?? '2048' })
    console.error(`[ci-resource-budget] ${JSON.stringify(budget)}`)
    console.log(`${budget.cpu} ${budget.concurrency} ${budget.affinityCount ?? 0} ${budget.preserveAffinity ? 1 : 0}`)
  } catch (error) {
    console.error(`[ci-resource-budget] ${error.message}`)
    process.exitCode = 2
  }
}
