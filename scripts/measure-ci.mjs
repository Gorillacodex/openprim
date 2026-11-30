import { spawn } from 'node:child_process'
import { performance } from 'node:perf_hooks'
import { inspectResources, sampleCounters } from './ci-resource-budget.mjs'

const [stage, separator, command, ...args] = process.argv.slice(2)
if (!/^[a-z][a-z0-9:-]{0,63}$/.test(stage ?? '') || separator !== '--' || !command) {
  console.error('Usage: node scripts/measure-ci.mjs STAGE -- COMMAND [ARGS...]')
  process.exitCode = 2
} else {
  const resources = inspectResources()
  const start = performance.now()
  console.error(`[ci-measure] ${JSON.stringify({ stage, event: 'start', counters: sampleCounters(resources) })}`)
  const grouped = process.platform !== 'win32'
  const child = spawn(command, args, { stdio: 'inherit', detached: grouped })
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP']
  const handlers = new Map(signals.map(signal => [signal, () => {
    try { if (grouped) process.kill(-child.pid, signal); else child.kill(signal) } catch (error) { if (error.code !== 'ESRCH') throw error }
  }]))
  for (const [signal, handler] of handlers) process.on(signal, handler)
  let spawnError = false
  child.on('error', error => { spawnError = true; console.error(`[ci-measure] command failed to start: ${error.code ?? 'unknown'}`) })
  child.on('close', (code, signal) => {
    for (const [name, handler] of handlers) process.removeListener(name, handler)
    console.error(`[ci-measure] ${JSON.stringify({ stage, event: 'end', elapsedMs: Math.round(performance.now() - start), code, signal, counters: sampleCounters(resources) })}`)
    if (signal) process.kill(process.pid, signal)
    else process.exitCode = spawnError ? 1 : code ?? 1
  })
}
