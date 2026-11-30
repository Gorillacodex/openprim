import type { Client, Pool, PoolClient, WebSocketLike } from '@neondatabase/serverless'

type NativeOperation = { receipt: Promise<void>; queued: boolean }
type Allocation = {
  client: Client
  connecting: boolean
  started: boolean
  connected: boolean
  ended: boolean
  sockets: Set<WebSocketLike>
  closedSockets: Set<WebSocketLike>
  release?: (discard?: boolean) => void
  end?: Promise<void>
  endReceiver?: unknown
  endArguments?: unknown[]
}

/** Instance-local admission; receipts describe native callbacks/promises, never user wrappers. */
export function createOwnedNeonAdmission(pool: Pool, inactive: () => Error, fail: (error: unknown) => void, assertOperation?: () => void) {
  let sealed = false
  let termination: Promise<void> | undefined
  const operations = new Set<NativeOperation>()
  const allocations = new Map<object, Allocation>()
  const receipt = (): { operation: NativeOperation; settle(): void } => {
    let resolve: () => void = () => undefined
    const operation: NativeOperation = { receipt: new Promise<void>((done) => { resolve = done }), queued: false }
    operations.add(operation)
    let settled = false
    return {
      operation,
      settle() {
        if (!settled) { settled = true; operations.delete(operation); resolve() }
      },
    }
  }
  const assertOpen = (): void => { if (sealed) throw inactive(); assertOperation?.() }
  const invokeQuery = (target: object, native: Client['query'] | Pool['query'], input: unknown[]): unknown => {
    assertOpen()
    const args = [...input]
    const config = args[0]
    if (config !== null && (typeof config === 'object' || typeof config === 'function')
      && typeof Reflect.get(config, 'submit') === 'function') throw inactive()
    const last = args.length - 1
    const positional = args[last]
    const configured = config !== null && typeof config === 'object' ? Reflect.get(config, 'callback') : undefined
    const callback = typeof positional === 'function' ? positional : configured
    const tracked = receipt()
    try {
      if (typeof callback === 'function') {
        const observed = function (this: unknown, ...values: unknown[]) {
          tracked.settle()
          if (values[0] == null && assertOperation !== undefined) {
            try { assertOpen() } catch (error) { values = [error] }
          }
          return Reflect.apply(callback, this, values)
        }
        if (typeof positional === 'function') args[last] = observed
        else args[0] = Object.assign({}, config, { callback: observed })
      }
      const result = Reflect.apply(native, target, args)
      if (result !== null && (typeof result === 'object' || typeof result === 'function')
        && typeof Reflect.get(result, 'then') === 'function') {
        const observed = Promise.resolve(result).then(
          (value) => { tracked.settle(); if (assertOperation !== undefined) assertOpen(); return value },
          (error: unknown) => { tracked.settle(); throw error },
        )
        void observed.catch(() => undefined)
        return observed
      }
      if (typeof callback === 'function') return result
      tracked.settle()
      fail(inactive())
      throw inactive()
    } catch (error) { tracked.settle(); throw error }
  }
  const nativePoolConnect = pool.connect
  const nativePoolQuery = pool.query
  // These closures are installed before Drizzle exposes $client. Capturing them
  // before termination cannot capture the original unsealed native method.
  Object.defineProperty(pool, 'query', {
    configurable: true, writable: false,
    value: (...args: unknown[]) => invokeQuery(pool, nativePoolQuery, args),
  })
  Object.defineProperty(pool, 'connect', {
    configurable: true, writable: false,
    value: (callback?: (...args: unknown[]) => unknown): unknown => {
      assertOpen()
      const tracked = receipt()
      const waitingBefore = pool.waitingCount
      const acquired = (error: unknown, client: PoolClient | undefined, done: ((discard?: boolean) => void) | undefined): [unknown, PoolClient | undefined, ((discard?: boolean) => void) | undefined] => {
        tracked.settle()
        if (error == null && client !== undefined && done !== undefined) {
          const allocation = allocations.get(client)
          if (allocation === undefined) {
            fail(inactive())
            try { done(true) } catch (cleanup) { fail(cleanup) }
            error = inactive()
            client = undefined
          } else {
            const nativeDone = done
            let released = false
            const release = (discard = false): void => {
              if (released) return
              released = true
              allocation.release = undefined
              try { nativeDone(discard || sealed) }
              catch (error) { fail(error); throw error }
            }
            allocation.release = release
            Object.defineProperty(client, 'release', { configurable: true, writable: true, value: release })
            done = release
            let admissionError: unknown
            try { assertOpen() } catch (error) { admissionError = error }
            if (sealed || admissionError !== undefined) {
              try { release(true) } catch { /* Recorded cleanup failure; never retry the consumed SDK release. */ }
              error = admissionError ?? inactive()
              client = undefined
            }
          }
        }
        if (callback !== undefined) Reflect.apply(callback, pool, [error, client, done])
        return [error, client, done]
      }
      if (callback !== undefined) {
        try {
          Reflect.apply(nativePoolConnect, pool, [acquired])
          tracked.operation.queued = pool.waitingCount > waitingBefore
        } catch (error) { tracked.settle(); throw error }
        return undefined
      }
      const result = new Promise<PoolClient>((resolve, reject) => {
        const completed = (error: unknown, client: PoolClient | undefined, done: ((discard?: boolean) => void) | undefined): void => {
          const outcome = acquired(error, client, done)
          error = outcome[0]
          client = outcome[1]
          if (error != null) reject(error)
          else if (client === undefined || sealed) reject(inactive())
          else resolve(client)
        }
        try {
          Reflect.apply(nativePoolConnect, pool, [completed])
          tracked.operation.queued = pool.waitingCount > waitingBefore
        } catch (error) { tracked.settle(); reject(error) }
      })
      void result.catch(() => undefined)
      return result
    },
  })
  return {
    assertOpen,
    register(client: Client) {
      const allocation: Allocation = { client, connecting: false, started: false, connected: false, ended: false, sockets: new Set(), closedSockets: new Set() }
      allocations.set(client, allocation)
      if (sealed) fail(inactive())
      const nativeQuery = client.query
      const nativeConnect = client.connect
      const nativeEnd = client.end
      Object.defineProperty(client, 'query', {
        configurable: true, writable: false,
        value: (...args: unknown[]) => invokeQuery(client, nativeQuery, args),
      })
      Object.defineProperty(client, 'connect', {
        configurable: true, writable: false,
        value: (callback?: (...args: unknown[]) => unknown): unknown => {
          assertOpen()
          allocation.connecting = true
          allocation.started = true
          const tracked = receipt()
          const completed = function (this: unknown, error?: unknown): void {
            allocation.connecting = false
            allocation.connected = error == null
            tracked.settle()
            if (callback !== undefined) Reflect.apply(callback, this, [error])
          }
          if (callback !== undefined) {
            try { return Reflect.apply(nativeConnect, client, [completed]) }
            catch (error) { completed(error); throw error }
          }
          const result = new Promise<void>((resolve, reject) => {
            try {
              Reflect.apply(nativeConnect, client, [function (this: unknown, error?: unknown) {
                completed.call(this, error)
                if (error == null) resolve()
                else reject(error)
              }])
            } catch (error) { completed(error); reject(error) }
          })
          void result.catch(() => undefined)
          return result
        },
      })
      // Native Pool removal and transaction finally converge on one native end.
      Object.defineProperty(client, 'end', {
        configurable: true, writable: false,
        value: (callback?: (error?: unknown) => void): unknown => {
          if (allocation.end === undefined) {
            if (allocation.ended) allocation.end = Promise.resolve()
            else {
              let resolveEnd: () => void = () => undefined
              let rejectEnd: (error: unknown) => void = () => undefined
              allocation.end = new Promise<void>((resolve, reject) => { resolveEnd = resolve; rejectEnd = reject })
              void allocation.end.catch(fail)
              const tracked = receipt()
              const completed = function (this: unknown, ...values: unknown[]): void {
                allocation.endReceiver = this
                allocation.endArguments = values
                tracked.settle()
                resolveEnd()
              }
              try { Reflect.apply(nativeEnd, client, [completed]) }
              catch (error) { tracked.settle(); rejectEnd(error) }
            }
          }
          if (callback !== undefined) {
            void allocation.end.then(
              () => Reflect.apply(callback, allocation.endReceiver, allocation.endArguments ?? []),
              (error: unknown) => Reflect.apply(callback, allocation.endReceiver, [error]),
            )
            return undefined
          }
          return allocation.end
        },
      })
      client.on('error', () => undefined)
      const forgetEnded = (): void => {
        if (allocation.ended && allocation.sockets.size > 0 && allocation.sockets.size === allocation.closedSockets.size) {
          allocations.delete(client)
        }
      }
      client.once('end', () => { allocation.ended = true; forgetEnded() })
      return {
        socket(socket: WebSocketLike): void {
          allocation.sockets.add(socket)
          socket.addEventListener('close', () => { allocation.closedSockets.add(socket); forgetEnded() })
          if (sealed) {
            try { socket.close() } catch (error) { fail(error) }
          }
        },
      }
    },
    terminate(beginPoolEnd: () => Promise<void>, settledTransports: () => Promise<void>): Promise<void> {
      if (termination !== undefined) return termination
      let resolveTermination: () => void = () => undefined
      let rejectTermination: (error: unknown) => void = () => undefined
      termination = new Promise<void>((resolve, reject) => { resolveTermination = resolve; rejectTermination = reject })
      void termination.catch(() => undefined)
      sealed = true
      // Stop SDK queue admission before closing clients: ending prevents pulseQueue
      // from constructing a replacement allocation after connection failure.
      const poolEnd = beginPoolEnd()
      void poolEnd.catch(fail)
      for (const operation of operations) {
        if (operation.queued && !pool.options.connectionTimeoutMillis) {
          // SDK pool.end abandons this native queue; no public cancellation seam.
          // Keep its receipt outstanding and report unsupported cleanup honestly.
          fail(inactive())
        }
      }
      for (const allocation of allocations.values()) {
        try {
          if (!allocation.ended && allocation.connected && !allocation.connecting) {
            void allocation.client.end().catch(fail)
          }
          if ((!allocation.ended && !allocation.started)
            || (allocation.connecting && allocation.sockets.size === 0)) fail(inactive())
          // Native end/failed-connect bookkeeping can precede actual WS close.
          // Initiate every still-observed transport independently of client state;
          // connecting clients never receive Client.end before callback settlement.
          for (const socket of allocation.sockets) {
            if (!allocation.closedSockets.has(socket)) socket.close()
          }
          allocation.release?.(true)
        } catch (error) { fail(error) }
      }
      const completion = Promise.all([poolEnd, ...[...operations].map((operation) => operation.receipt)])
        .then(async () => {
          await settledTransports()
          if (operations.size !== 0) throw inactive()
        })
      void completion.then(resolveTermination, rejectTermination)
      return termination
    },
  }
}
