import { spawn } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

function identity(pid) {
  const stat = readFileSync('/proc/' + pid + '/stat', 'utf8')
  const fields = stat.slice(stat.lastIndexOf(') ') + 2).trim().split(/\s+/)
  return { pid, pgid: Number(fields[2]), sid: Number(fields[3]), start: BigInt(fields[19]) }
}
function members(pgid) {
  const result = []
  for (const name of readdirSync('/proc')) {
    if (!/^[0-9]+$/.test(name)) continue
    try {
      const actual = identity(Number(name))
      if (actual.pgid === pgid) result.push(actual)
    } catch {}
  }
  return result
}
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function waitEmpty(pgid, closed, limit = 1000) {
  const until = performance.now() + limit
  while (performance.now() < until) {
    if (closed() && members(pgid).length === 0) return true
    await delay(10)
  }
  return closed() && members(pgid).length === 0
}
async function execute(mode) {
  const negative = mode !== undefined
  const file = fileURLToPath(new URL(negative ? './neon-native-profile-negative.mjs' : './neon-native-profile.mjs', import.meta.url))
  const child = spawn(process.execPath, negative ? [file, mode] : [file], {
    detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let owned
  let descendant
  let descendantReady
  const handshake = new Promise((resolve) => { descendantReady = resolve })
  let stdout = ''
  let stderrBytes = 0
  let closed = false
  let result
  let finish
  const ended = new Promise((resolve) => { finish = resolve })
  child.stdout.on('data', (bytes) => {
    stdout = (stdout + bytes.toString()).slice(-4096)
    if (mode === 'leader-exit') {
      for (const line of stdout.split('\n')) {
        try {
          const message = JSON.parse(line)
          if (message.kind === 'surviving-descendant' && Number.isInteger(message.pid)) {
            descendant = identity(message.pid)
            descendantReady()
          }
        } catch {}
      }
    }
  })
  child.stderr.on('data', (bytes) => { stderrBytes += bytes.length })
  child.once('spawn', () => {
    // Missing observation never rejects early or cancels the independent timer.
    try { if (mode !== 'identity-unavailable') owned = identity(child.pid) } catch {}
  })
  child.once('error', () => { result = { code: null, signal: null, spawnFailed: true }; finish('spawn-failed') })
  child.once('exit', (code, signal) => { result = { code, signal }; finish('exit') })
  child.once('close', () => { closed = true })
  let timer
  const budget = new Promise((resolve) => { timer = setTimeout(() => resolve('deadline'), mode === 'leader-exit' ? 3000 : negative ? 100 : 15000) })
  const trigger = await Promise.race([ended, budget])
  clearTimeout(timer)
  if (mode === 'leader-exit' && trigger === 'exit') {
    let handshakeTimer
    try {
      await Promise.race([handshake, new Promise((resolve) => {
        handshakeTimer = setTimeout(resolve, 500)
      })])
    } finally { clearTimeout(handshakeTimer) }
  }
  const receipt = { trigger, childPgid: child.pid, identityObserved: owned !== undefined,
    guardedKill: false, cleanupConfirmed: false, guardRejected: false, outcome: 'failed' }
  const group = members(child.pid)
  receipt.survivingDescendantObserved = trigger === 'exit' && descendant !== undefined
    && descendant.pid !== child.pid && group.some((entry) =>
      entry.pid === descendant.pid && entry.pgid === child.pid && entry.sid === child.pid
      && entry.start === descendant.start)
  if (receipt.survivingDescendantObserved) {
    receipt.survivingDescendant = { pid: descendant.pid, pgid: descendant.pgid,
      sid: descendant.sid, start: descendant.start.toString() }
  }
  if (owned?.pgid === child.pid && owned.sid === child.pid) {
    let leaderMatches = true
    try { leaderMatches = identity(child.pid).start === owned.start } catch {}
    // A surviving group remains in the fresh session established by detached
    // spawn. Observe every member again before signaling this owned group.
    let safe = false
    try {
      safe = leaderMatches && group.every((entry) =>
        entry.sid === child.pid && entry.start >= owned.start
        && identity(entry.pid).start === entry.start)
    } catch {}

    if (mode === 'guard-rejected') { safe = false; receipt.guardRejected = true }
    if (safe && group.length > 0) {
      try { process.kill(-child.pid, 'SIGKILL'); receipt.guardedKill = true } catch {}
    }
    receipt.cleanupConfirmed = await waitEmpty(child.pid, () => closed)
  } else {
    // Unknown ownership is a finite failed receipt, never permission to signal.
    await waitEmpty(child.pid, () => closed)
  }
  receipt.result = result
  receipt.stderrBytes = stderrBytes
  receipt.groupEmpty = members(child.pid).length === 0
  receipt.childClosed = closed
  if (!negative && trigger === 'exit' && result?.code === 0
    && receipt.cleanupConfirmed && !receipt.guardedKill) receipt.outcome = 'passed'
  if (!receipt.cleanupConfirmed) {
    child.unref()
    child.stdout.destroy()
    child.stderr.destroy()
  }
  return { receipt, stdout }
}
export async function runNeonNativeProfile() {
  const { receipt, stdout } = await execute()
  if (receipt.outcome !== 'passed') throw new Error('isolated native profile failed: ' + JSON.stringify(receipt))
  return { ...JSON.parse(stdout.trim().split('\n').at(-1)), ...receipt }
}
export async function runNeonNativeNegative(mode) {
  const { receipt } = await execute(mode)
  return receipt
}
