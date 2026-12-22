import type { Pool, PoolClient, WebSocketConstructor } from '@neondatabase/serverless'
import type { Logger } from 'drizzle-orm'
import { drizzle, type NeonDatabase } from 'drizzle-orm/neon-serverless'
import type { Schema } from '../index.js'
import type { createNeonOperation } from './neon-operation.js'
import { createOwnedNeonAdmission } from './neon-owned-admission.js'

export class NeonOwnedClientError extends Error {
  override readonly name = 'NeonOwnedClientError'
  readonly code = 'NEON_OWNED_CLIENT' as const
  constructor(readonly reason: 'inactive' | 'unsupported-query' | 'outstanding-query' | 'unconfirmed-commit' | 'unsupported-transport') {
    super('NEON_OWNED_CLIENT')
  }
}

export function isNeonOwnedClientError(error: unknown): error is NeonOwnedClientError {
  if (!error || typeof error !== 'object') return false
  const value = error as Record<string, unknown>
  return value.name === 'NeonOwnedClientError' && value.code === 'NEON_OWNED_CLIENT'
    && value.message === value.code
    && (value.reason === 'inactive' || value.reason === 'unsupported-query'
      || value.reason === 'outstanding-query' || value.reason === 'unconfirmed-commit'
      || value.reason === 'unsupported-transport')
}

export class NeonCleanupError extends Error {
  override readonly name = 'NeonCleanupError'
  readonly code = 'NEON_CLEANUP' as const
  constructor(readonly cause: unknown) { super('NEON_CLEANUP') }
}

export function isNeonCleanupError(error: unknown): error is NeonCleanupError {
  if (!error || typeof error !== 'object') return false
  const value = error as Record<string, unknown>
  return value.name === 'NeonCleanupError' && value.code === 'NEON_CLEANUP'
    && value.message === value.code && 'cause' in value
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return value !== null && (typeof value === 'object' || typeof value === 'function')
    && typeof Reflect.get(value, 'then') === 'function'
}

/** Internal: owns only clients borrowed from the factory-created pool. */
export function createOwnedNeonLifecycle<S extends Schema>(pool: Pool, schema: S | undefined, operation?: ReturnType<typeof createNeonOperation>, logger?: Logger): {
  transaction: NeonDatabase<S>['transaction']
  close(): Promise<void>
  terminate(): Promise<void>
} {
  const transports = new Set<Promise<void>>()
  const endings = new WeakMap<object, Promise<void>>()
  let closing = false
  let closePromise: Promise<void> | undefined
  let broken = false
  let cleanupFailure: unknown
  let rejectFailure: (error: NeonCleanupError) => void = () => undefined
  const observedFailure = new Promise<never>((_resolve, reject) => { rejectFailure = reject })
  void observedFailure.catch(() => undefined)
  const breakLifecycle = (error: unknown): void => {
    if (!broken) {
      cleanupFailure = error
      broken = true
      rejectFailure(new NeonCleanupError(error))
    }
  }
  const admission = createOwnedNeonAdmission(pool, () => new NeonOwnedClientError('inactive'), breakLifecycle, operation === undefined ? undefined : () => { operation.assertOpen() })
  const NativeClient = pool.Client
  // Pool.Client and client.neonConfig.webSocketConstructor are public SDK1.1.0
  // instance seams. Track allocation before connect, including failed connects.
  pool.Client = class extends NativeClient {
    constructor(...args: ConstructorParameters<typeof NativeClient>) {
      admission.assertOpen()
      if (operation !== undefined) {
        const config = args[0]
        const timeouts = operation.clamp({
          connectionTimeoutMillis: pool.options.connectionTimeoutMillis,
          query_timeout: typeof pool.options.query_timeout === 'number' ? pool.options.query_timeout : undefined,
          statement_timeout: typeof pool.options.statement_timeout === 'number' ? pool.options.statement_timeout : undefined,
        })
        args[0] = { ...(typeof config === 'object' && config !== null ? config : {}), ...timeouts }
      }
      super(...args)
      const ownedAllocation = admission.register(this)
      let ended = false
      let sockets = 0
      let closedSockets = 0
      let resolveReceipt: () => void = () => undefined
      const receipt = new Promise<void>((resolve) => { resolveReceipt = resolve })
      endings.set(this, receipt)
      transports.add(receipt)
      void receipt.then(() => { transports.delete(receipt) })
      const complete = (): void => {
        if (ended && sockets > 0 && sockets === closedSockets) resolveReceipt()
      }
      this.once('end', () => {
        ended = true
        if (sockets === 0) breakLifecycle(new NeonCleanupError(undefined))
        complete()
      })
      const Socket = this.neonConfig.webSocketConstructor
        ?? (typeof globalThis.WebSocket === 'function' ? globalThis.WebSocket : undefined)
      if (Socket === undefined) {
        // SDK fallback transport construction is not observed by this seam.
        breakLifecycle(new NeonCleanupError(undefined))
        throw new NeonOwnedClientError('unsupported-transport')
      }
      const lifecycle = this
      this.neonConfig.webSocketConstructor = class extends (Socket as WebSocketConstructor) {
        constructor(...socketArgs: unknown[]) {
          try {
            super(...socketArgs)
          } catch (error) {
            // SDK may fall back to Upgrade/fetch. Never qualify its settlement.
            breakLifecycle(error)
            throw error
          }
          sockets += 1
          let closed = false
          this.addEventListener('close', () => {
            if (!closed) { closed = true; closedSockets += 1 }
            complete()
          })
          ownedAllocation.socket(this)
          if (ended || !endings.has(lifecycle)) breakLifecycle(new NeonCleanupError(undefined))
        }
      }
    }
  }
  // SDK1.1.0 disables fetch optimization for this owned pool's connect listener.
  pool.on('connect', () => undefined)
  // Native Pool's idle listener can emit after release(true)/end. Its known
  // allocation is already removed by SDK bookkeeping and remains tracked until
  // actual closure; an unobserved allocation cannot qualify cleanup.
  pool.on('error', (error: unknown, client: object) => {
    if (client === null || typeof client !== 'object' || !endings.has(client)) {
      breakLifecycle(error)
    }
  })

  const transaction: NeonDatabase<S>['transaction'] = async (callback, config) => {
    if (closing || broken) throw new NeonOwnedClientError('inactive')
    const client = await pool.connect()
    const transportEnd = endings.get(client)
    if (transportEnd === undefined) {
      breakLifecycle(new NeonCleanupError(undefined))
      try { client.release(true) } catch (error) { breakLifecycle(error) }
      throw new NeonCleanupError(cleanupFailure)
    }
    let active = true
    let inCallback = false
    let callbackReturned = false
    let pending = 0
    let queryFailed = false
    let commitConfirmed = false
    let hasPrimary = false
    let hasBodyPrimary = false
    let primary: unknown
    let failed = false
    const assertActive = (): void => {
      admission.assertOpen()
      if (!active) throw new NeonOwnedClientError('inactive')
    }
    const observeFailure = (error: unknown, controlQuery: boolean): void => {
      queryFailed = true
      if (controlQuery && !hasPrimary) {
        hasPrimary = true
        primary = error
      }
    }
    const observeResult = (result: unknown, commitQuery: boolean): void => {
      if (commitQuery) {
        commitConfirmed = result !== null && typeof result === 'object'
          && Reflect.get(result, 'command') === 'COMMIT'
      }
    }
    const handleClientError = (): void => { queryFailed = true }
    client.on('error', handleClientError)
    const queryClient = new Proxy(client, {
      get(target, property) {
        assertActive()
        const member = Reflect.get(target, property, target)
        if (typeof member !== 'function') return member
        if (property !== 'query') {
          return (...args: unknown[]) => {
            assertActive()
            const result: unknown = Reflect.apply(member, target, args)
            return result === target ? queryClient : result
          }
        }
        return (...args: unknown[]) => {
          assertActive()
          const query = args[0]
          if (query !== null && (typeof query === 'object' || typeof query === 'function')
            && (typeof Reflect.get(query, 'submit') === 'function'
              || typeof Reflect.get(query, 'callback') === 'function')) {
            queryFailed = true
            throw new NeonOwnedClientError('unsupported-query')
          }
          const controlQuery = !inCallback
          const commitQuery = controlQuery && callbackReturned
          pending += 1
          let settled = false
          const settle = (): void => {
            if (!settled) { settled = true; pending -= 1 }
          }
          const last = args.length - 1
          const nativeCallback = args[last]
          const callbackMode = typeof nativeCallback === 'function'
          if (callbackMode) {
            args[last] = function (this: unknown, ...callbackArgs: unknown[]) {
              settle()
              if (callbackArgs[0]) observeFailure(callbackArgs[0], controlQuery)
              else observeResult(callbackArgs[1], commitQuery)
              return Reflect.apply(nativeCallback, this, callbackArgs)
            }
          }
          try {
            const result: unknown = Reflect.apply(member, target, args)
            if (isPromiseLike(result)) {
              const tracked = Promise.resolve(result).then(
                (value) => { settle(); observeResult(value, commitQuery); return value },
                (error: unknown) => { settle(); observeFailure(error, controlQuery); throw error },
              )
              void tracked.catch(() => undefined)
              return tracked
            }
            if (callbackMode) return result
            queryFailed = true
            throw new NeonOwnedClientError('unsupported-query')
          } catch (error) {
            settle()
            observeFailure(error, controlQuery)
            throw error
          }
        }
      },
    })
    try {
      if (closing || broken) throw new NeonOwnedClientError('inactive')
      const result = await drizzle(queryClient as PoolClient, { schema, logger }).transaction(async (tx) => {
        inCallback = true
        try {
          const value = await callback(tx)
          callbackReturned = true
          return value
        } catch (error) {
          hasPrimary = true
          hasBodyPrimary = true
          primary = error
          throw error
        } finally {
          inCallback = false
        }
      }, config)
      operation?.assertOpen()
      if (pending !== 0) throw new NeonOwnedClientError('outstanding-query')
      if (!commitConfirmed) throw new NeonOwnedClientError('unconfirmed-commit')
      return result
    } catch (error) {
      failed = true
      // Keep the native Drizzle wrapper when it still exposes our actual primary.
      // Failed ROLLBACK may have replaced it; retain the underlying control primary
      // in that case without inventing the lost wrapper object's identity.
      if (hasPrimary && !hasBodyPrimary && error !== null && typeof error === 'object'
        && Reflect.get(error, 'cause') === primary) throw error
      throw hasPrimary ? primary : error
    } finally {
      active = false
      const discard = failed || queryFailed || pending !== 0 || !commitConfirmed || closing || broken
      try {
        client.release(discard)
      } catch (error) {
        breakLifecycle(error)
        if (!failed) throw new NeonCleanupError(error)
      } finally {
        if (!discard) client.removeListener('error', handleClientError)
      }
      // SDK release(true) removes pool bookkeeping before transport termination.
      // A successful receipt requires actual WebSocket close and native client end.
      if (discard && !broken) {
        try {
          await Promise.race([transportEnd, observedFailure])
        } catch (error) {
          if (!failed) throw error
          // Cleanup failure cannot replace a propagated operation primary.
        } finally {
          client.removeListener('error', handleClientError)
        }
      }
    }
  }

  let terminatePromise: Promise<void> | undefined
  let poolEndPromise: Promise<void> | undefined
  const beginPoolEnd = (): Promise<void> => {
    closing = true
    if (poolEndPromise === undefined) {
      let resolveEnd: () => void = () => undefined
      let rejectEnd: (error: unknown) => void = () => undefined
      poolEndPromise = new Promise<void>((resolve, reject) => { resolveEnd = resolve; rejectEnd = reject })
      void poolEndPromise.catch(() => undefined)
      try { void Promise.resolve(pool.end()).then(resolveEnd, rejectEnd) }
      catch (error) { breakLifecycle(error); rejectEnd(new NeonCleanupError(error)) }
    }
    return poolEndPromise
  }
  const settledTransports = async (): Promise<void> => {
    if (broken) throw new NeonCleanupError(cleanupFailure)
    await Promise.race([Promise.all([...transports]), observedFailure])
    if (broken) throw new NeonCleanupError(cleanupFailure)
  }
  return {
    transaction,
    terminate(): Promise<void> {
      if (terminatePromise !== undefined) return terminatePromise
      let resolveTermination: () => void = () => undefined
      let rejectTermination: (error: unknown) => void = () => undefined
      terminatePromise = new Promise<void>((resolve, reject) => { resolveTermination = resolve; rejectTermination = reject })
      void terminatePromise.catch(() => undefined)
      try {
        void Promise.race([observedFailure, admission.terminate(beginPoolEnd, settledTransports)])
          .then(resolveTermination, rejectTermination)
      } catch (error) { breakLifecycle(error); rejectTermination(new NeonCleanupError(error)) }
      return terminatePromise
    },
    close(): Promise<void> {
      if (closePromise !== undefined) return closePromise
      let resolveClose: () => void = () => undefined
      let rejectClose: (error: unknown) => void = () => undefined
      closePromise = new Promise<void>((resolve, reject) => { resolveClose = resolve; rejectClose = reject })
      void closePromise.catch(() => undefined)
      const poolEnd = beginPoolEnd()
      const completion = broken ? Promise.reject(new NeonCleanupError(cleanupFailure))
        : Promise.race([observedFailure, poolEnd.then(
          async () => {
            if (broken) throw new NeonCleanupError(cleanupFailure)
            await Promise.all([...transports])
            if (broken) throw new NeonCleanupError(cleanupFailure)
          },
          (error: unknown) => { throw new NeonCleanupError(error) },
        )])
      void completion.then(resolveClose, rejectClose)
      return closePromise
    },
  }
}
