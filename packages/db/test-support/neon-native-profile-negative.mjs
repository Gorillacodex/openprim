import { spawn } from 'node:child_process'
const mode = process.argv[2]
if (mode === 'timeout') {
  setInterval(() => undefined, 1000)
} else if (mode === 'leader-exit') {
  const descendant = spawn(process.execPath, ['-e', 'setInterval(() => undefined, 1000)'], { stdio: 'ignore' })
  descendant.once('spawn', () => {
    process.stdout.write(JSON.stringify({ kind: 'surviving-descendant', pid: descendant.pid }) + '\n', () => {
      setTimeout(() => { process.exitCode = 1; process.exit() }, 30)
    })
  })
} else if (mode === 'identity-unavailable' || mode === 'guard-rejected') {
  // Deliberately finite fixture: controller must report unknown ownership,
  // rather than signal without proof or hang waiting forever.
  setTimeout(() => { process.exitCode = 1 }, 150)
} else {
  throw new Error('unsupported negative fixture mode')
}
