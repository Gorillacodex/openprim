import { connect } from 'node:net'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { startNativeProofDatabase } from '../../../tools/native-financial-proof-db.mjs'

// Disposable RFC6455 binary proxy to ONLY the fixture's PostgreSQL UNIX socket.
// Client uses Node's real WebSocket implementation. No external service is used.
export async function startNeonNativeFixture() {
  const native = await startNativeProofDatabase({}, async () => {})
  const sockets = new Set()
  const clientWebSockets = new Set()
  const state = { fault: undefined, faultConsumed: 0, sleepAdmissions: 0, nativeEnds: 0, opens: 0, closes: 0, allocations: 0, backendPids: new Set() }
  const waiters = new Set()
  const notify = () => { if (sockets.size === 0) for (const resolve of waiters) resolve() }
  const server = createServer()
  server.on('upgrade', (request, websocket, head) => {
    state.allocations += 1
    sockets.add(websocket)
    websocket.on('error', () => {})
    websocket.on('end', () => websocket.end())
    websocket.on('close', () => { sockets.delete(websocket); state.closes += 1; notify() })
    if (state.fault === 'connect-stall') { state.faultConsumed += 1; websocket.resume(); return }
    const accept = createHash('sha1').update(request.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    websocket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n')
    state.opens += 1
    const postgres = connect({ path: join(native.pool.options.host, '.s.PGSQL.5432') })
    sockets.add(postgres)
    postgres.on('error', () => websocket.destroy())
    postgres.on('close', () => { sockets.delete(postgres); websocket.destroy(); notify() })
    websocket.on('close', () => postgres.destroy())
    let incoming = head
    let lostCommit = false
    let response = Buffer.alloc(0)
    let backendMessages = Buffer.alloc(0)
    function send(bytes) {
      const header = Buffer.alloc(bytes.length < 126 ? 2 : 4)
      header[0] = 130
      if (bytes.length < 126) header[1] = bytes.length
      else { header[1] = 126; header.writeUInt16BE(bytes.length, 2) }
      websocket.write(Buffer.concat([header, bytes]))
    }
    postgres.on('data', (bytes) => {
      backendMessages = Buffer.concat([backendMessages, bytes])
      while (backendMessages.length >= 5) {
        const length = backendMessages.readInt32BE(1) + 1
        if (backendMessages.length < length) break
        const frame = backendMessages.subarray(0, length)
        backendMessages = backendMessages.subarray(length)
        // PostgreSQL18 BackendKeyData: K, length, backend PID. Do not read key.
        // https://www.postgresql.org/docs/18/protocol-message-formats.html
        if (frame[0] === 75) state.backendPids.add(frame.readInt32BE(5))
      }
      if (!lostCommit) { send(bytes); return }
      response = Buffer.concat([response, bytes])
      while (response.length >= 5) {
        const length = response.readInt32BE(1) + 1
        if (response.length < length) break
        const frame = response.subarray(0, length)
        response = response.subarray(length)
        if (frame[0] === 67 && frame.subarray(5).toString() === 'COMMIT\0') {
          websocket.destroy()
          return
        }
      }
    })
    function receive() {
      while (incoming.length >= 2) {
        const opcode = incoming[0] & 15
        const masked = (incoming[1] & 128) !== 0
        let length = incoming[1] & 127
        let offset = 2
        if (length === 126) {
          if (incoming.length < 4) return
          length = incoming.readUInt16BE(2); offset = 4
        } else if (length === 127) {
          if (incoming.length < 10) return
          const wide = incoming.readBigUInt64BE(2)
          if (wide > 1048576n) { websocket.destroy(); return }
          length = Number(wide); offset = 10
        }
        const maskOffset = offset
        if (masked) offset += 4
        if (incoming.length < offset + length) return
        const bytes = Buffer.from(incoming.subarray(offset, offset + length))
        if (masked) for (let i = 0; i < bytes.length; i++) bytes[i] ^= incoming[maskOffset + (i % 4)]
        incoming = incoming.subarray(offset + length)
        if (opcode === 8) {
          websocket.end(Buffer.from([136, 0]))
          postgres.destroy()
          return
        }
        if (opcode !== 2) { websocket.destroy(); return }
        if (state.fault === 'startup-stall' && bytes[0] !== 81) { state.faultConsumed += 1; continue }
        const text = bytes[0] === 81 ? bytes.subarray(5, bytes.length - 1).toString().trim().toUpperCase() : ''
        if ((text.startsWith('BEGIN') && state.fault === 'begin-stall')
          || (text === 'COMMIT' && state.fault === 'commit-stall')
          || (text === 'ROLLBACK' && state.fault === 'rollback-stall')) { state.faultConsumed += 1; continue }
        if (text.startsWith('BEGIN') && state.fault === 'begin-fail') { state.faultConsumed += 1; websocket.destroy(); return }
        if (text === 'ROLLBACK' && state.fault === 'rollback-fail') { state.faultConsumed += 1; websocket.destroy(); return }
        if (text === 'COMMIT' && state.fault === 'lost-commit') { state.faultConsumed += 1; lostCommit = true }
        if (text.startsWith('SELECT PG_SLEEP(')) state.sleepAdmissions += 1
        postgres.write(bytes)
      }
    }
    websocket.on('data', (bytes) => { incoming = Buffer.concat([incoming, bytes]); receive() })
    receive()
  })
  async function stop() {
    const failures = []
    for (const socket of sockets) socket.destroy()
    if (server.listening) {
      try { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())) }
      catch (error) { failures.push(error) }
    }
    try { await native.stop() } catch (error) { failures.push(error) }
    if (failures.length) throw new AggregateError(failures, 'native fixture cleanup failed')
  }
  try {
    await native.pool.query('CREATE TABLE neon_deadline_proof (id integer PRIMARY KEY)')
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
  } catch (primary) {
    try { await stop() } catch (cleanup) {
      if (primary !== null && typeof primary === 'object') {
        Object.defineProperty(primary, 'cleanupFailure', { value: cleanup })
      }
    }
    throw primary
  }
  const address = server.address()
  return {
    native, state,
    clientSocketStates() { return [...clientWebSockets].map((socket) => socket.readyState) },
    injectClientSocketError() {
      if (clientWebSockets.size !== 1) throw new Error('owned socket error fixture requires one allocation')
      for (const socket of clientWebSockets) socket.dispatchEvent(new Event('error'))
    },
    transportConfig() {
      return { webSocketConstructor: WebSocket, pipelineConnect: false,
        coalesceWrites: false, useSecureWebSocket: false,
        wsProxy: () => '127.0.0.1:' + address.port }
    },
    inventory() { return { sockets: sockets.size, allocations: state.allocations, closes: state.closes } },
    async activeSleep(pids) {
      for (let attempt = 0; attempt < 100; attempt++) {
        const result = await native.pool.query("select pid from pg_stat_activity where pid = ANY($1::integer[]) AND state = 'active' AND query ILIKE 'select pg_sleep(%' AND clock_timestamp() - query_start < interval '250 milliseconds'", [pids])
        if (result.rows.length) return result.rows.map((row) => row.pid)
      }
      throw new Error('owned sleep query admission not observed')
    },
    async backendGone(pids) {
      // Client/WS closure is not server cancellation. The controlled one-second
      // sleep can finish server-side after EOF; observe actual absence separately.
      const started = performance.now()
      const deadline = started + 2500
      let absentReads = 0
      let observedActive = false
      while (performance.now() < deadline) {
        const result = await native.pool.query({
          text: 'select pid,state from pg_stat_activity where pid = ANY($1::integer[])',
          values: [pids], query_timeout: Math.max(1, Math.ceil(deadline - performance.now())),
        })
        if (performance.now() >= deadline) throw new Error('native backend observation budget exhausted')
        observedActive ||= result.rows.some((row) => row.state === 'active')
        absentReads = result.rows.length === 0 ? absentReads + 1 : 0
        // Two fresh independent reads; never infer absence from a transport event.
        if (absentReads === 2) return { elapsedMs: performance.now() - started, observedActive }
      }
      throw new Error('native backend inventory did not settle')
    },
    async settle() {
      if (sockets.size) {
        let finish
        const ready = new Promise((resolve) => { finish = resolve; waiters.add(resolve) })
        let timer
        try {
          await Promise.race([ready, new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('native proxy inventory did not settle')), 2000)
          })])
        } finally { clearTimeout(timer); waiters.delete(finish) }
      }
      await this.backendGone([...state.backendPids])
    },
    clientClass(Base) {
      class ObservedWebSocket extends WebSocket {
        constructor(...args) {
          super(...args)
          clientWebSockets.add(this)
          this.addEventListener('close', () => clientWebSockets.delete(this))
        }
      }
      return class extends Base {
        constructor(...args) {
          super(...args)
          this.once('end', () => { state.nativeEnds += 1 })
          this.neonConfig.webSocketConstructor = ObservedWebSocket
          this.neonConfig.pipelineConnect = false
          this.neonConfig.coalesceWrites = false
          this.neonConfig.useSecureWebSocket = false
          this.neonConfig.wsProxy = () => '127.0.0.1:' + address.port
        }
      }
    },
    stop,
  }
}
