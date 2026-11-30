import { afterEach, expect, it, vi } from 'vitest'
import { createNeonOperation, NeonOperationError, isNeonOperationError } from './neon-operation.js'

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

it.each([0, -1, NaN, Infinity, 2_147_483_648])('rejects invalid or exhausted time before attachment: %s', (remainingMs) => {
  expect(() => createNeonOperation({ signal: new AbortController().signal, remainingMs: () => remainingMs }))
    .toThrow(NeonOperationError)
})

it('rejects pre-aborted operations without creating native custody', () => {
  const controller = new AbortController()
  controller.abort()
  expect(() => createNeonOperation({ signal: controller.signal, remainingMs: () => 100 }))
    .toThrow(expect.objectContaining({ reason: 'aborted' }))
})

it('caps native construction timeouts without extending caller bounds', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  const operation = createNeonOperation({ signal: new AbortController().signal, remainingMs: () => 100 })
  expect(operation.clamp({ connectionTimeoutMillis: 20, query_timeout: 500 }))
    .toEqual({ connectionTimeoutMillis: 20, query_timeout: 100, statement_timeout: 100 })
  vi.advanceTimersByTime(40)
  expect(operation.clamp({})).toEqual({ connectionTimeoutMillis: 60, query_timeout: 60, statement_timeout: 60 })
  operation.dispose()
})

it('never renews a deadline when the remaining callback increases', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  let remaining = 100
  const terminate = vi.fn(async () => undefined)
  const operation = createNeonOperation({ signal: new AbortController().signal, remainingMs: () => remaining })
  operation.attach(terminate)
  vi.advanceTimersByTime(50)
  remaining = 1000
  expect(operation.assertOpen()).toBe(50)
  await vi.advanceTimersByTimeAsync(50)
  expect(terminate).toHaveBeenCalledOnce()
  expect(() => operation.assertOpen()).toThrow(expect.objectContaining({ reason: 'expired' }))
  operation.dispose()
})

it('initiates one owned termination on cancellation without declaring its settlement', async () => {
  const controller = new AbortController()
  let resolve!: () => void
  let settled = false
  const actual = new Promise<void>((done) => { resolve = done }).then(() => { settled = true })
  const terminate = vi.fn(() => actual)
  const operation = createNeonOperation({ signal: controller.signal, remainingMs: () => 1000 })
  operation.attach(terminate)
  controller.abort()
  expect(terminate).toHaveBeenCalledOnce()
  expect(() => operation.assertOpen()).toThrow(expect.objectContaining({ reason: 'aborted' }))
  await Promise.resolve()
  expect(settled).toBe(false)
  resolve()
  await actual
  operation.dispose()
})

it('closes only its own handle and removes its monitor', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  const controller = new AbortController()
  const terminate = vi.fn(async () => undefined)
  const operation = createNeonOperation({ signal: controller.signal, remainingMs: () => 100 })
  operation.attach(terminate)
  operation.dispose()
  controller.abort()
  vi.advanceTimersByTime(1000)
  expect(terminate).not.toHaveBeenCalled()
  expect(() => operation.assertOpen()).toThrow(expect.objectContaining({ reason: 'closed' }))
})

it('turns a throwing clock callback into a safe typed failure and initiates cleanup', () => {
  let fails = false
  const terminate = vi.fn(async () => undefined)
  const operation = createNeonOperation({
    signal: new AbortController().signal,
    remainingMs: () => { if (fails) throw new Error('private clock detail'); return 100 },
  })
  operation.attach(terminate)
  fails = true
  expect(() => operation.assertOpen()).toThrow('NEON_OPERATION')
  expect(terminate).toHaveBeenCalledOnce()
  operation.dispose()
})

it('recognizes only the complete structural public error contract', () => {
  expect(isNeonOperationError(new NeonOperationError('expired'))).toBe(true)
  expect(isNeonOperationError({ name: 'NeonOperationError', message: 'NEON_OPERATION', code: 'NEON_OPERATION', reason: 'aborted' })).toBe(true)
  expect(isNeonOperationError({ code: 'NEON_OPERATION' })).toBe(false)
  expect(isNeonOperationError(null)).toBe(false)
})

it('rearms cancellation when an admission observes an earlier enclosing deadline', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
  let remaining = 100
  const terminate = vi.fn(async () => undefined)
  const operation = createNeonOperation({ signal: new AbortController().signal, remainingMs: () => remaining })
  operation.attach(terminate)
  vi.advanceTimersByTime(40)
  remaining = 10
  expect(operation.assertOpen()).toBe(10)
  await vi.advanceTimersByTimeAsync(10)
  expect(terminate).toHaveBeenCalledOnce()
  expect(() => operation.assertOpen()).toThrow(expect.objectContaining({ reason: 'expired' }))
  operation.dispose()
})
