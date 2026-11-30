import { invalid } from './errors.js'

const encoder = new TextEncoder()
export const MAX_MINOR = 9_223_372_036_854_775_807n
export const MAX_INTEGER = 2_147_483_647
const unsafeKeys = new Set(['__proto__', 'constructor', 'prototype'])
/** Inspect descriptors before reading any field; limits include ignored transport data. */
export function bounded(value: unknown): void {
  let bytes = 0, nodes = 0
  const active = new Set<object>()
  function charge(amount: number) { bytes += amount; if (bytes > 262_144) invalid() }
  function stringBytes(text: string) {
    if (text.length > 8192) invalid()
    charge(encoder.encode(JSON.stringify(text)).length)
  }
  function visit(item: unknown, depth: number): void {
    if (++nodes > 4096 || depth > 10) invalid()
    if (item === null || item === undefined) { charge(4); return }
    if (typeof item === 'string') { stringBytes(item); return }
    if (typeof item === 'boolean') { charge(item ? 4 : 5); return }
    if (typeof item === 'number') { if (!Number.isFinite(item)) invalid(); charge(String(item).length); return }
    if (typeof item === 'bigint') {
      if (item < -MAX_MINOR || item > MAX_MINOR) invalid()
      charge(item.toString().length + 2); return
    }
    if (typeof item !== 'object' || active.has(item)) invalid()
    const array = Array.isArray(item), prototype = Object.getPrototypeOf(item)
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) invalid()
    const keys = Reflect.ownKeys(item)
    if (array ? item.length > 128 || keys.length !== item.length + 1 : keys.length > 64) invalid()
    active.add(item); charge(2)
    for (const [index, key] of keys.entries()) {
      if (array && key === 'length') continue
      if (typeof key !== 'string' || unsafeKeys.has(key)) invalid()
      if (array && (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= item.length)) invalid()
      const descriptor = Object.getOwnPropertyDescriptor(item, key)
      if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) invalid()
      if (!array) { stringBytes(key); charge(1) }
      if (index > 0) charge(1)
      visit(descriptor.value, depth + 1)
    }
    active.delete(item)
  }
  visit(value, 0)
}
export function object(value: unknown, keys?: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid()
  if (keys && Object.keys(value).some(key => !keys.includes(key))) invalid()
  return value as Record<string, unknown>
}
export function text(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value || value.length > max || value.trim() !== value || /[\x00-\x1f\x7f\ud800-\udfff]/u.test(value)) invalid()
  return value
}
export function key(value: unknown, max: number): string {
  const result = text(value, max)
  if (!/^[A-Za-z0-9_-]+$/.test(result)) invalid()
  return result
}
export function uuid(value: unknown): string {
  const result = text(value, 36)
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(result)) invalid()
  return result.toLowerCase()
}
export function currency(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Z]{3}$/.test(value)) invalid()
  return value
}
export function integer(value: unknown, min = 1, max = MAX_INTEGER): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) invalid()
  return value
}
export function money(value: unknown): bigint {
  let amount: bigint
  if (typeof value === 'bigint') amount = value
  else if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) amount = BigInt(value)
  else if (typeof value === 'string' && /^(0|[1-9][0-9]{0,18})$/.test(value)) amount = BigInt(value)
  else return invalid()
  if (amount < 0n || amount > MAX_MINOR) invalid()
  return amount
}
