import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { drizzle } from 'drizzle-orm/node-postgres'
import pg from 'pg'
import { withTransactionIdentity } from '@platform-modules/db'
import { initdbCached, postgresCommand, stopPostgres, trackPostgresPool } from '../tooling/pg-template/index.js'

// Test-only native runner shared by the account and payout proofs, never a library runtime dependency.
export async function startNativeProofDatabase(schema, prepare) {
  const platformPackage = { 'linux-x64': 'linux-x64', 'linux-arm64': 'linux-arm64', 'darwin-arm64': 'darwin-arm64', 'darwin-x64': 'darwin-x64' }[`${process.platform}-${process.arch}`]
  assert.ok(platformPackage, 'A supported native PostgreSQL test package is required')
  const require = createRequire(import.meta.url)
  const bin = join(dirname(require.resolve(`@embedded-postgres/${platformPackage}`)), '..', 'native', 'bin')
  const dataDir = await mkdtemp(join(tmpdir(), 'platform-financial-proof-'))
  const env = { ...process.env, LANG: 'C', LC_ALL: 'C' }
  let processHandle, pool, closePool
  const stop = async () => {
    const results = await Promise.allSettled(closePool ? [closePool()] : [])
    await stopPostgres(processHandle)
    await rm(dataDir, { recursive: true, force: true })
    const failure = results.find(result => result.status === 'rejected')
    if (failure) throw failure.reason
  }
  try {
    await initdbCached({ initdbBin: join(bin, 'initdb'), dataDir, user: 'test', args: ['-A', 'trust', '--no-sync', '--encoding=UTF8'], env })
    // Unique socket directory isolates identical port numbers without claiming any TCP listener.
    const command = postgresCommand(join(bin, 'postgres'), ['-D', dataDir, '-k', dataDir, '-p', '5432', '-c', 'listen_addresses=', '-c', 'dynamic_shared_memory_type=mmap'], env)
    processHandle = spawn(command.file, command.args, { env, stdio: 'ignore' })
    await once(processHandle, 'spawn')
    pool = new pg.Pool({ host: dataDir, port: 5432, user: 'test', database: 'postgres', max: 6, connectionTimeoutMillis: 2000, statement_timeout: 15000 })
    closePool = trackPostgresPool(pool)
    let lastError
    for (let attempt = 0; attempt < 60; attempt++) {
      try { await pool.query('SELECT 1'); lastError = undefined; break }
      catch (error) { lastError = error; await delay(100) }
    }
    if (lastError) throw lastError
    const db = withTransactionIdentity(drizzle(pool, { schema }))
    await prepare(db)
    return { db, pool, stop }
  } catch (error) { await stop(); throw error }
}
