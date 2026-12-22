import { createNeonOperation } from './neon-operation.js'
import { beforeEach, expect, it, vi } from 'vitest'
import { sql } from 'drizzle-orm'
import type { Pool } from '@neondatabase/serverless'
import { createOwnedNeonLifecycle, isNeonCleanupError, isNeonOwnedClientError } from './neon-owned-lifecycle.js'
import { getTransactionIdentity, withTransactionIdentity } from '../index.js'

vi.mock('@neondatabase/serverless', () => ({ Pool: class {} }))

class SocketFixture {
  static constructionFailure: unknown
  constructor() { if (SocketFixture.constructionFailure !== undefined) throw SocketFixture.constructionFailure }
  readonly listeners = new Map<string, (() => void)[]>()
  readyState = 1
  binaryType = 'arraybuffer'
  closeDeferred = false
  closeRequests = 0
  closeObserved = false
  addEventListener(event: string, listener: () => void): void {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener])
  }
  send(): void {}
  close(): void {
    this.closeRequests++
    if (!this.closeDeferred) this.deliverClose()
  }
  deliverClose(): void {
    if (this.closeObserved) return
    this.closeObserved = true
    this.readyState = 3
    for (const listener of this.listeners.get('close') ?? []) listener()
  }
}
type Result = { command: string; rows: unknown[] }
class ClientFixture {
  readonly neonConfig = { webSocketConstructor: SocketFixture }
  socket: SocketFixture | undefined
  readonly listeners = new Map<string, Set<(...args: unknown[]) => void>>()
  readonly queries: string[] = []
  readonly releases: boolean[] = []
  readonly failures = new Map<string, unknown>()
  readonly deferred = new Map<string, Promise<Result>>()
  releaseFailure: unknown
  connectFailure: unknown
  endDeferred = false
  socketCloseDeferred = false
  ended = false
  capturedQuery: ((...args: unknown[]) => unknown) | undefined
  on(event: string, listener: (...args: unknown[]) => void): this {
    const listeners = this.listeners.get(event) ?? new Set()
    listeners.add(listener); this.listeners.set(event, listeners); return this
  }
  once(event: string, listener: (...args: unknown[]) => void): this {
    const wrapped = (...args: unknown[]) => { this.removeListener(event, wrapped); listener(...args) }
    return this.on(event, wrapped)
  }
  removeListener(event: string, listener: (...args: unknown[]) => void): this {
    this.listeners.get(event)?.delete(listener); return this
  }
  emit(event: string, ...args: unknown[]): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) listener(...args)
  }
  connect(callback: (error?: unknown) => void): void {
    this.socket ??= new this.neonConfig.webSocketConstructor()
    queueMicrotask(() => {
      if (this.connectFailure !== undefined) { this.finishEnd(); callback(this.connectFailure) }
      else callback()
    })
  }
  end(callback?: () => void): Promise<void> | undefined {
    const result = this.ended ? Promise.resolve() : new Promise<void>((resolve) => {
      this.once('end', () => resolve())
      if (!this.endDeferred) queueMicrotask(() => this.finishEnd())
    })
    if (callback !== undefined) { void result.then(callback); return undefined }
    return result
  }
  query(config: string | { text: string }, values?: unknown, callback?: unknown): unknown {
    expect(this).toBe(clientBeingCalled)
    const text = typeof config === 'string' ? config : config.text
    const command = text.trim().split(/\s+/)[0]!.toUpperCase()
    this.queries.push(command)
    const work = this.failures.has(command) ? Promise.reject(this.failures.get(command))
      : this.deferred.get(command) ?? Promise.resolve({ command, rows: [] })
    const cb = typeof callback === 'function' ? callback : typeof values === 'function' ? values : undefined
    if (cb !== undefined) {
      void work.then((result) => cb.call(this, null, result), (error: unknown) => cb.call(this, error))
      return undefined
    }
    return work
  }
  release(discard: boolean): void {
    this.releases.push(discard)
    if (this.releaseFailure !== undefined) throw this.releaseFailure
    if (discard && !this.endDeferred) queueMicrotask(() => this.finishEnd())
  }
  finishEnd(): void {
    this.ended = true
    this.emit('end')
    if (!this.socketCloseDeferred) this.socket?.close()
  }
}
let clientBeingCalled: ClientFixture
class PoolFixture {
  Client = ClientFixture
  readonly clients: ClientFixture[] = []
  readonly listeners = new Map<string, (client: ClientFixture) => unknown>()
  ended = false
  endFailure: unknown
  connectFailure: unknown
  readonly options = { connectionTimeoutMillis: 100 }
  waitingCount = 0
  connect(callback: (error: unknown, client?: ClientFixture, done?: (discard: boolean) => void) => void): void {
    const client = this.clients.find((candidate) => !candidate.ended) ?? new this.Client()
    if (!this.clients.includes(client)) { this.clients.push(client); this.listeners.get('connect')?.(client) }
    clientBeingCalled = client
    const acquired = (error?: unknown): void => {
      if (error !== undefined) { callback(error); return }
      if (this.connectFailure !== undefined) { client.finishEnd(); callback(this.connectFailure); return }
      this.listeners.get('acquire')?.(client)
      callback(undefined, client, (discard) => ClientFixture.prototype.release.call(client, discard))
    }
    if (client.socket === undefined) client.connect(acquired)
    else queueMicrotask(acquired)
  }
  query(...args: unknown[]): unknown {
    return new Promise((resolve, reject) => this.connect((error, client, done) => {
      if (error) { reject(error); return }
      Promise.resolve(Reflect.apply(client!.query, client!, args)).then(
        (result) => { done!(false); resolve(result) },
        (failure) => { done!(true); reject(failure) },
      )
    }))
  }
  on(event: string, listener: (client: ClientFixture) => unknown): this { this.listeners.set(event, listener); return this }
  end(): Promise<void> {
    this.ended = true
    if (this.endFailure !== undefined) return Promise.reject(this.endFailure)
    for (const client of this.clients) if (!client.endDeferred) queueMicrotask(() => client.finishEnd())
    return Promise.resolve()
  }
}
function fixture(client = new ClientFixture(), operation?: ReturnType<typeof createNeonOperation>) {
  const pool = new PoolFixture()
  let firstAllocation = true
  pool.Client = class extends ClientFixture {
    constructor() {
      super()
      if (firstAllocation) { firstAllocation = false; return client }
    }
  }
  const lifecycle = createOwnedNeonLifecycle(pool as unknown as Pool, undefined, operation)
  operation?.attach(lifecycle.terminate)
  pool.clients.push(new pool.Client())
  return { pool, client, lifecycle }
}
beforeEach(() => { vi.clearAllMocks() })

it('preserves native transaction branding and releases a confirmed settled COMMIT', async () => {
  const { client, lifecycle } = fixture()
  const db = withTransactionIdentity(lifecycle)
  await db.transaction(async (tx) => {
    expect(getTransactionIdentity(tx as never)).toBeDefined()
    await tx.execute(sql`select 1`)
  })
  expect(client.queries).toEqual(['BEGIN', 'SELECT', 'COMMIT'])
  expect(client.releases).toEqual([false])
  const close = lifecycle.close()
  expect(lifecycle.close()).toBe(close)
  await close
  expect(client.ended).toBe(true)
})

it('reports every statement of an owned transaction to the logger', async () => {
  const logged: string[] = []
  const pool = new PoolFixture()
  const lifecycle = createOwnedNeonLifecycle(pool as unknown as Pool, undefined, undefined, {
    logQuery: (query) => { logged.push(query.trim()) },
  })
  await lifecycle.transaction(async (tx) => { await tx.execute(sql`select 1`) })
  expect(logged).toEqual(['begin', 'select 1', 'commit'])
  await lifecycle.close()
})

it.each(['BEGIN', 'COMMIT'])('discards %s failure and preserves its primary over failed rollback', async (command) => {
  const { client, lifecycle } = fixture()
  const primary = new Error(command)
  client.failures.set(command, primary)
  client.failures.set('ROLLBACK', new Error('cleanup'))
  const operation = lifecycle.transaction(async () => 1)
  if (command === 'BEGIN') await expect(operation).rejects.toMatchObject({ cause: primary })
  else await expect(operation).rejects.toBe(primary)
  expect(client.releases).toEqual([true])
  expect(client.ended).toBe(true)
  await lifecycle.close()
})

it('preserves a propagated body error when ROLLBACK fails', async () => {
  const { client, lifecycle } = fixture()
  const primary = new Error('body')
  client.failures.set('ROLLBACK', new Error('rollback'))
  await expect(lifecycle.transaction(async () => { throw primary })).rejects.toBe(primary)
  expect(client.releases).toEqual([true])
  await lifecycle.close()
})

it.each(['body', 'commit'])('does not retain a handled query error before distinct %s failure', async (phase) => {
  const { client, lifecycle } = fixture()
  client.failures.set('SELECT', new Error('handled'))
  const primary = new Error(phase)
  if (phase === 'commit') client.failures.set('COMMIT', primary)
  client.failures.set('ROLLBACK', new Error('rollback'))
  await expect(lifecycle.transaction(async (tx) => {
    await tx.execute(sql`select 1`).catch(() => undefined)
    if (phase === 'body') throw primary
    return 1
  })).rejects.toBe(primary)
  expect(client.releases).toEqual([true])
  await lifecycle.close()
})

it('rejects a COMMIT response whose actual command is ROLLBACK', async () => {
  const { client, lifecycle } = fixture()
  client.deferred.set('COMMIT', Promise.resolve({ command: 'ROLLBACK', rows: [] }))
  await expect(lifecycle.transaction(async () => 1)).rejects.toMatchObject({ reason: 'unconfirmed-commit' })
  expect(client.releases).toEqual([true])
  await lifecycle.close()
})

it('keeps disposal and close pending until the actual owned client end event', async () => {
  const { client, lifecycle } = fixture()
  client.endDeferred = true
  const primary = new Error('body')
  let transactionSettled = false
  const operation = lifecycle.transaction(async () => { throw primary })
  void operation.catch(() => { transactionSettled = true })
  await vi.waitFor(() => { expect(client.releases).toEqual([true]) })
  expect(client.releases).toEqual([true])
  expect(transactionSettled).toBe(false)
  let closeSettled = false
  const close = lifecycle.close().then(() => { closeSettled = true })
  for (let i = 0; i < 4; i += 1) await Promise.resolve()
  expect(closeSettled).toBe(false)
  client.finishEnd()
  await expect(operation).rejects.toBe(primary)
  await close
})

it('preserves a primary plus release failure and rejects cleanup without false settlement', async () => {
  const { client, lifecycle } = fixture()
  const primary = new Error('body')
  client.releaseFailure = new Error('release')
  client.endDeferred = true
  await expect(lifecycle.transaction(async () => { throw primary })).rejects.toBe(primary)
  await expect(lifecycle.close()).rejects.toSatisfy(isNeonCleanupError)
  await expect(lifecycle.transaction(async () => 1)).rejects.toSatisfy(isNeonOwnedClientError)
  client.finishEnd()
})

it('reports pool end failure once and never closes an unrelated pool', async () => {
  const { pool, lifecycle } = fixture()
  const unrelated = new PoolFixture()
  pool.endFailure = new Error('end')
  const close = lifecycle.close()
  expect(lifecycle.close()).toBe(close)
  await expect(close).rejects.toSatisfy(isNeonCleanupError)
  expect(unrelated.ended).toBe(false)
})

it('discards failed rollback and isolates the next native checkout', async () => {
  const { client, pool, lifecycle } = fixture()
  client.failures.set('ROLLBACK', new Error('rollback'))
  await expect(lifecycle.transaction(async () => { throw new Error('body') })).rejects.toThrow('body')
  await lifecycle.transaction(async (tx) => { await tx.execute(sql`select 2`) })
  expect(pool.clients).toHaveLength(2)
  expect(pool.clients[1]!.queries).toEqual(['BEGIN', 'SELECT', 'COMMIT'])
  expect(client.queries).toEqual(['BEGIN', 'ROLLBACK'])
  await lifecycle.close()
})

it('handles a checked-out client error without uncaught EventEmitter failure', async () => {
  const { client, lifecycle } = fixture()
  await lifecycle.transaction(async () => { client.emit('error', new Error('transport')) })
  expect(client.releases).toEqual([true])
  await lifecycle.close()
})

it('exposes structural typed error guards', () => {
  expect(isNeonOwnedClientError({ name: 'NeonOwnedClientError', code: 'NEON_OWNED_CLIENT',
    message: 'NEON_OWNED_CLIENT', reason: 'inactive' })).toBe(true)
  expect(isNeonOwnedClientError({ reason: 'inactive' })).toBe(false)
  expect(isNeonCleanupError({ name: 'NeonCleanupError', code: 'NEON_CLEANUP',
    message: 'NEON_CLEANUP', cause: new Error() })).toBe(true)
  expect(isNeonCleanupError(null)).toBe(false)
})

it('rejects outstanding native work instead of reusing a successful-looking COMMIT', async () => {
  const { client, lifecycle } = fixture()
  let rejectQuery!: (error: unknown) => void
  client.deferred.set('SELECT', new Promise<Result>((_resolve, reject) => { rejectQuery = reject }))
  await expect(lifecycle.transaction(async (tx) => {
    const session = Reflect.get(tx, 'session') as { client: ClientFixture }
    void session.client.query('select 1')
    return 1
  })).rejects.toMatchObject({ reason: 'outstanding-query' })
  expect(client.releases).toEqual([true])
  rejectQuery(new Error('terminated outstanding query'))
  await lifecycle.close()
})

it('rejects deferred query invocation after owned release and preserves native callback receiver', async () => {
  const { client, lifecycle } = fixture()
  let escaped!: ClientFixture['query']
  await lifecycle.transaction(async (tx) => {
    const session = Reflect.get(tx, 'session') as { client: ClientFixture }
    escaped = session.client.query
    await new Promise<void>((resolve, reject) => {
      const returned = escaped('select 1', function (this: unknown, error: unknown, result: Result) {
        expect(this).toBe(client)
        if (error) reject(error)
        else { expect(result.command).toBe('SELECT'); resolve() }
      })
      expect(returned).toBeUndefined()
    })
  })
  expect(() => escaped('select 2')).toThrow(expect.objectContaining({ reason: 'inactive' }))
  expect(client.queries).toEqual(['BEGIN', 'SELECT', 'COMMIT'])
  await lifecycle.close()
})

it.each([{ submit: () => undefined }, { text: 'select 1', callback: () => undefined }])(
  'rejects unobservable query forms before native dispatch', async (config) => {
    const { client, lifecycle } = fixture()
    await expect(lifecycle.transaction(async (tx) => {
      const session = Reflect.get(tx, 'session') as { client: ClientFixture }
      session.client.query(config as never)
    })).rejects.toMatchObject({ reason: 'unsupported-query' })
    expect(client.queries).toEqual(['BEGIN', 'ROLLBACK'])
    expect(client.releases).toEqual([true])
    await lifecycle.close()
  },
)

it('does not equate native client end with delayed actual WebSocket close', async () => {
  const { client, lifecycle } = fixture()
  await lifecycle.transaction(async () => undefined)
  client.socketCloseDeferred = true
  let settled = false
  const close = lifecycle.close().then(() => { settled = true })
  await Promise.resolve()
  await Promise.resolve()
  expect(client.ended).toBe(true)
  expect(settled).toBe(false)
  client.socket!.close()
  await close
})

it('tracks a failed allocation before any pool connect event', async () => {
  const { client, pool, lifecycle } = fixture()
  client.socketCloseDeferred = true
  pool.connectFailure = new Error('connection failed')
  await expect(lifecycle.transaction(async () => undefined)).rejects.toBe(pool.connectFailure)
  let settled = false
  const close = lifecycle.close().then(() => { settled = true })
  await Promise.resolve()
  await Promise.resolve()
  expect(settled).toBe(false)
  client.socket!.close()
  await close
})

it('rewraps native fluent return values so they cannot escape released admission', async () => {
  const { lifecycle } = fixture()
  let captured: { query(text: string): unknown } | undefined
  await lifecycle.transaction(async (tx) => {
    const session = Reflect.get(tx, 'session')
    const owned = Reflect.get(session, 'client')
    captured = owned.on('notice', () => undefined)
    expect(captured).toBe(owned)
  })
  expect(() => captured!.query('select 1')).toThrow('NEON_OWNED_CLIENT')
  await lifecycle.close()
})

it('rejects callable Submittables before native dispatch', async () => {
  const { client, lifecycle } = fixture()
  await lifecycle.transaction(async (tx) => {
    const query = Object.assign(() => undefined, { submit: () => undefined })
    const owned = Reflect.get(Reflect.get(tx, 'session'), 'client')
    expect(() => owned.query(query)).toThrow('NEON_OWNED_CLIENT')
  })
  expect(client.queries).toEqual(['BEGIN', 'COMMIT'])
  expect(client.releases).toEqual([true])
  await lifecycle.close()
})

it('rejects an unknown pool error arriving while actual close is pending', async () => {
  const { client, pool, lifecycle } = fixture()
  await lifecycle.transaction(async () => undefined)
  client.socketCloseDeferred = true
  const close = lifecycle.close()
  await Promise.resolve()
  await Promise.resolve()
  const error = new Error('unobserved allocation error')
  const listener = pool.listeners.get('error') as unknown as (error: unknown, client: object) => void
  listener(error, {})
  client.socket!.close()
  await expect(close).rejects.toMatchObject({ code: 'NEON_CLEANUP', cause: error })
})

it('reports an observed unknown cleanup failure without waiting for an absent actual close', async () => {
  const { client, pool, lifecycle } = fixture()
  await lifecycle.transaction(async () => undefined)
  client.socketCloseDeferred = true
  const close = lifecycle.close()
  await vi.waitFor(() => { expect(client.ended).toBe(true) })
  const error = new Error('unknown allocation')
  const listener = pool.listeners.get('error') as unknown as (error: unknown, client: object) => void
  listener(error, {})
  await expect(close).rejects.toMatchObject({ code: 'NEON_CLEANUP', cause: error })
  expect(client.socket!.readyState).toBe(1)
  client.socket!.close()
  await expect(lifecycle.close()).rejects.toMatchObject({ code: 'NEON_CLEANUP' })
})

it('fails cleanup if socket construction becomes unobservable during receipt wait', async () => {
  const { client, pool, lifecycle } = fixture()
  await lifecycle.transaction(async () => undefined)
  client.socketCloseDeferred = true
  const close = lifecycle.close()
  await vi.waitFor(() => { expect(client.ended).toBe(true) })
  const error = new Error('socket constructor failed')
  SocketFixture.constructionFailure = error
  try {
    const allocation = new pool.Client()
    expect(() => new allocation.neonConfig.webSocketConstructor()).toThrow(error)
    await expect(close).rejects.toMatchObject({ code: 'NEON_CLEANUP', cause: error })
    expect(client.socket!.readyState).toBe(1)
  } finally {
    SocketFixture.constructionFailure = undefined
    client.socket!.close()
  }
})

it('preserves transaction primary when observed cleanup failure interrupts disposal wait', async () => {
  const { client, pool, lifecycle } = fixture()
  client.endDeferred = true
  const primary = new Error('body primary')
  const operation = lifecycle.transaction(async () => { throw primary })
  void operation.catch(() => undefined)
  await vi.waitFor(() => { expect(client.releases).toEqual([true]) })
  const listener = pool.listeners.get('error') as unknown as (error: unknown, client: object) => void
  listener(new Error('cleanup failed'), {})
  await expect(operation).rejects.toBe(primary)
  await expect(lifecycle.close()).rejects.toMatchObject({ code: 'NEON_CLEANUP' })
  expect(client.ended).toBe(false)
  client.finishEnd()
})

it('distinguishes caller cleanup budget expiry from later actual transport settlement', async () => {
  const { client, lifecycle } = fixture()
  await lifecycle.transaction(async () => undefined)
  client.socketCloseDeferred = true
  let confirmed = false
  const close = lifecycle.close().then(() => { confirmed = true; return 'settled' })
  let timer: ReturnType<typeof setTimeout> | undefined
  const budget = new Promise<string>((resolve) => { timer = setTimeout(() => resolve('cleanup-unsettled'), 20) })
  try {
    expect(await Promise.race([close, budget])).toBe('cleanup-unsettled')
    expect(confirmed).toBe(false)
    expect(client.socket!.readyState).toBe(1)
    client.socket!.close()
    expect(await close).toBe('settled')
    expect(confirmed).toBe(true)
  } finally { clearTimeout(timer); client.socket!.close() }
})

it('retains failed transaction primary across no-event caller budget expiry and later actual settlement', async () => {
  const { client, lifecycle } = fixture()
  client.endDeferred = true
  const primary = new Error('body primary before no close event')
  let operationSettled = false
  const operation = lifecycle.transaction(async () => { throw primary })
  void operation.catch(() => { operationSettled = true })
  await vi.waitFor(() => { expect(client.releases).toEqual([true]) })
  let cleanupConfirmed = false
  const close = lifecycle.close().then(() => { cleanupConfirmed = true; return 'settled' })
  let timer: ReturnType<typeof setTimeout> | undefined
  const budget = new Promise<string>((resolve) => { timer = setTimeout(() => resolve('cleanup-unsettled'), 20) })
  try {
    expect(await Promise.race([close, budget])).toBe('cleanup-unsettled')
    expect(operationSettled).toBe(false)
    expect(cleanupConfirmed).toBe(false)
    expect(client.ended).toBe(false)
    client.finishEnd()
    await expect(operation).rejects.toBe(primary)
    await close
    expect(cleanupConfirmed).toBe(true)
  } finally { clearTimeout(timer); client.finishEnd() }
})

it('preserves an undefined propagated body primary despite a rollback wrapper', async () => {
  const { client, lifecycle } = fixture()
  client.failures.set('ROLLBACK', new Error('rollback failure'))
  await expect(lifecycle.transaction(async () => { throw undefined })).rejects.toBeUndefined()
  await lifecycle.close()
})

it('preserves the actual available native COMMIT wrapper when rollback succeeds', async () => {
  const { client, lifecycle } = fixture()
  const primary = new Error('commit failed')
  client.failures.set('COMMIT', primary)
  await expect(lifecycle.transaction(async () => undefined)).rejects.toMatchObject({
    query: 'commit', params: [], cause: primary,
  })
  await lifecycle.close()
})

it('seals captured pool and client methods and terminates without waiting for body JavaScript', async () => {
  const { pool, client, lifecycle } = fixture()
  let resume!: () => void
  let entered!: () => void
  const ready = new Promise<void>((resolve) => { entered = resolve })
  const body = new Promise<void>((resolve) => { resume = resolve })
  const capturedConnect = pool.connect
  const capturedPoolQuery = pool.query
  let capturedClientQuery!: ClientFixture['query']
  const operation = lifecycle.transaction(async () => {
    capturedClientQuery = client.query
    entered()
    await body
    throw new Error('continuing body primary')
  })
  void operation.catch(() => undefined)
  await ready
  const termination = lifecycle.terminate()
  expect(lifecycle.terminate()).toBe(termination)
  await termination
  expect(client.ended).toBe(true)
  expect(client.socket!.readyState).toBe(3)
  expect(client.releases).toEqual([true])
  expect(() => capturedConnect(() => undefined)).toThrow('NEON_OWNED_CLIENT')
  expect(() => capturedPoolQuery('select 2')).toThrow('NEON_OWNED_CLIENT')
  expect(() => capturedClientQuery('select 3')).toThrow('NEON_OWNED_CLIENT')
  resume()
  await expect(operation).rejects.toThrow('continuing body primary')
  expect(client.releases).toEqual([true])
  await lifecycle.close()
})

it('tracks direct native work until it settles and requires delayed actual socket closure', async () => {
  const { pool, client, lifecycle } = fixture()
  await lifecycle.transaction(async () => undefined)
  let rejectQuery!: (error: unknown) => void
  client.deferred.set('SELECT', new Promise<Result>((_resolve, reject) => { rejectQuery = reject }))
  const operation = pool.query('select 1')
  void Promise.resolve(operation).catch(() => undefined)
  await vi.waitFor(() => { expect(client.queries.at(-1)).toBe('SELECT') })
  client.socketCloseDeferred = true
  client.socket!.closeDeferred = true
  const termination = lifecycle.terminate()
  let settled = false
  void termination.then(() => { settled = true })
  await vi.waitFor(() => { expect(client.ended).toBe(true) })
  expect(settled).toBe(false)
  rejectQuery(new Error('native query stopped'))
  await expect(operation).rejects.toThrow('native query stopped')
  expect(settled).toBe(false)
  expect(client.socket!.closeRequests).toBeGreaterThan(0)
  expect(client.socket!.closeObserved).toBe(false)
  client.socket!.deliverClose()
  await termination
  expect(client.releases.at(-1)).toBe(true)
})

it('keeps a finite caller budget distinct from actual termination and retains failed body primary', async () => {
  const { client, lifecycle } = fixture()
  let resume!: () => void
  let entered!: () => void
  const ready = new Promise<void>((resolve) => { entered = resolve })
  const body = new Promise<void>((resolve) => { resume = resolve })
  const primary = new Error('body primary after budget')
  const operation = lifecycle.transaction(async () => { entered(); await body; throw primary })
  void operation.catch(() => undefined)
  await ready
  client.socketCloseDeferred = true
  client.socket!.closeDeferred = true
  const termination = lifecycle.terminate()
  let confirmed = false
  void termination.then(() => { confirmed = true })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const budget = new Promise<string>((resolve) => { timer = setTimeout(() => resolve('unsettled'), 20) })
    expect(await Promise.race([termination.then(() => 'settled'), budget])).toBe('unsettled')
    expect(confirmed).toBe(false)
    expect(client.socket!.closeRequests).toBeGreaterThan(0)
    expect(client.socket!.closeObserved).toBe(false)
    client.socket!.deliverClose()
    await termination
    resume()
    await expect(operation).rejects.toBe(primary)
  } finally { clearTimeout(timer); client.socket!.deliverClose(); resume() }
})

it('does not terminate an unrelated owned handle', async () => {
  const first = fixture()
  const second = fixture()
  await first.lifecycle.transaction(async () => undefined)
  await first.lifecycle.terminate()
  expect(second.pool.ended).toBe(false)
  await second.lifecycle.transaction(async () => undefined)
  await second.lifecycle.terminate()
})

it('caches the attempt before a public socket close listener synchronously reenters termination', async () => {
  const { client, lifecycle } = fixture()
  await lifecycle.transaction(async () => undefined)
  let reentered: Promise<void> | undefined
  client.socket!.addEventListener('close', () => { reentered = lifecycle.terminate() })
  const attempt = lifecycle.terminate()
  await attempt
  expect(reentered).toBe(attempt)
  expect(client.releases).toEqual([false])
})

it('rejects observed unknown cleanup failure during termination without inventing a close receipt', async () => {
  const { client, pool, lifecycle } = fixture()
  await lifecycle.transaction(async () => undefined)
  client.socketCloseDeferred = true
  client.socket!.closeDeferred = true
  const attempt = lifecycle.terminate()
  await vi.waitFor(() => { expect(client.ended).toBe(true) })
  expect(client.socket!.closeRequests).toBeGreaterThan(0)
  expect(client.socket!.closeObserved).toBe(false)
  const listener = pool.listeners.get('error') as unknown as (error: unknown, client: object) => void
  const primary = new Error('unobserved termination allocation')
  listener(primary, {})
  await expect(attempt).rejects.toMatchObject({ code: 'NEON_CLEANUP', cause: primary })
  expect(client.socket!.readyState).toBe(1)
  client.socket!.deliverClose()
  await expect(lifecycle.terminate()).rejects.toMatchObject({ code: 'NEON_CLEANUP', cause: primary })
})

it('initiates actual socket closure even when native end was already observed', async () => {
  const { client, lifecycle } = fixture()
  await lifecycle.transaction(async () => undefined)
  client.socketCloseDeferred = true
  client.finishEnd()
  expect(client.ended).toBe(true)
  expect(client.socket!.readyState).toBe(1)
  await lifecycle.terminate()
  expect(client.socket!.readyState).toBe(3)
})

it('closes an observed socket after a failed native connection has already ended', async () => {
  const { client, lifecycle } = fixture()
  const primary = new Error('native connecting failure')
  client.connectFailure = primary
  client.socketCloseDeferred = true
  await expect(lifecycle.transaction(async () => undefined)).rejects.toBe(primary)
  expect(client.ended).toBe(true)
  expect(client.socket!.readyState).toBe(1)
  await lifecycle.terminate()
  expect(client.socket!.readyState).toBe(3)
})

it('records a raw checkout release failure, rethrows it, and never retries the consumed release', async () => {
  const { pool, client, lifecycle } = fixture()
  await new Promise<void>((resolve, reject) => pool.connect((error) => error ? reject(error) : resolve()))
  const primary = new Error('raw native release failed')
  client.releaseFailure = primary
  expect(() => client.release(false)).toThrow(primary)
  expect(client.releases).toEqual([false])
  await expect(lifecycle.terminate()).rejects.toMatchObject({ code: 'NEON_CLEANUP', cause: primary })
  client.release(true)
  expect(client.releases).toEqual([false])
})

it('reports a late acquisition release failure without throwing from the native callback or retrying', async () => {
  const { pool, client, lifecycle } = fixture()
  const primary = new Error('late native release failed')
  client.releaseFailure = primary
  let attempt: Promise<void> | undefined
  pool.on('acquire', () => { attempt = lifecycle.terminate() })
  const acquisition = new Promise((resolve, reject) => pool.connect((error, acquired) => error ? reject(error) : resolve(acquired)))
  await expect(acquisition).rejects.toMatchObject({ code: 'NEON_OWNED_CLIENT' })
  await expect(attempt).rejects.toMatchObject({ code: 'NEON_CLEANUP', cause: primary })
  expect(client.releases).toEqual([true])
  client.release(true)
  expect(client.releases).toEqual([true])
})

it('operation expiration rejects the next transaction statement before native dispatch', async () => {
  let remaining = 1000
  const operation = createNeonOperation({ signal: new AbortController().signal, remainingMs: () => remaining })
  const { client, lifecycle } = fixture(new ClientFixture(), operation)
  try {
    await expect(lifecycle.transaction(async (tx) => {
      remaining = 0
      await tx.execute(sql`select 1`)
    })).rejects.toThrow()
    expect(client.queries).toEqual(['BEGIN'])
    await lifecycle.terminate()
    expect(client.ended).toBe(true)
  } finally { operation.dispose() }
})

it('operation cancellation seals pending query continuation and still awaits native settlement', async () => {
  const controller = new AbortController()
  const operation = createNeonOperation({ signal: controller.signal, remainingMs: () => 1000 })
  const { client, lifecycle } = fixture(new ClientFixture(), operation)
  let resolve!: (result: Result) => void
  client.deferred.set('SELECT', new Promise<Result>((done) => { resolve = done }))
  let continued = false
  const result = lifecycle.transaction(async (tx) => {
    await tx.execute(sql`select 1`)
    continued = true
    await tx.execute(sql`select 2`)
  })
  void result.catch(() => undefined)
  try {
    await vi.waitFor(() => expect(client.queries).toEqual(['BEGIN', 'SELECT']))
    controller.abort()
    let terminated = false
    const cleanup = lifecycle.terminate().then(() => { terminated = true })
    await Promise.resolve()
    expect(terminated).toBe(false)
    resolve({ command: 'SELECT', rows: [] })
    await expect(result).rejects.toThrow()
    await cleanup
    expect(continued).toBe(false)
    expect(client.queries).toEqual(['BEGIN', 'SELECT'])
  } finally { operation.dispose() }
})
