import { invalid } from './errors.js'

const encoder = new TextEncoder()

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) invalid()
  const row = value as Record<string, unknown>
  for (const key of ['__proto__', 'constructor', 'prototype']) if (Object.hasOwn(row, key)) invalid()
  return row
}
export function text(value: unknown, limit = 256, empty = false): string {
  if (typeof value !== 'string' || (!empty && value.length === 0) || value.length > limit || /[\x00-\x1f\x7f\ud800-\udfff]/u.test(value)) invalid()
  return value
}
export function uuid(value: unknown): string {
  const result = text(value, 36)
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(result)) invalid()
  return result.toLowerCase()
}
export function currency(value: unknown): string { const result = text(value, 3); if (!/^[A-Z]{3}$/.test(result)) invalid(); return result }
export function money(value: unknown): bigint {
  let result: bigint
  if (typeof value === 'bigint') result = value
  else if (typeof value === 'number' && Number.isSafeInteger(value)) result = BigInt(value)
  else if (typeof value === 'string' && /^(0|[1-9][0-9]{0,18})$/.test(value)) result = BigInt(value)
  else return invalid()
  if (result < 0n || result > 9223372036854775807n) invalid()
  return result
}
export function integer(value: unknown, maximum = 10000, minimum = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) invalid()
  return value
}
export function date(value: unknown): Date {
  if (!(value instanceof Date) && (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value))) invalid()
  const result = value instanceof Date ? new Date(value.getTime()) : new Date(value)
  if (!Number.isFinite(result.getTime()) || result.getUTCFullYear() < 1 || result.getUTCFullYear() > 9999
    || (typeof value === 'string' && result.toISOString() !== value)) invalid()
  return result
}
export function array(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) invalid()
  const result = Array.from(value); if (result.some(item => item === undefined)) invalid(); return result
}
export function choice<T extends string>(value: unknown, choices: readonly T[]): T {
  if (typeof value !== 'string' || !choices.some(item => item === value)) invalid()
  return value as T
}
export function nullable<T>(value: unknown, decode: (value: unknown) => T): T | null { return value === null ? null : decode(value) }
export function copied(value: unknown): unknown {
  let nodes = 0, bytes = 0
  function charge(length: number): void { bytes += length; if (bytes > 524288) invalid() }
  function encoded(value: string, maximum: number, empty = false): string {
    const result = text(value, maximum, empty)
    charge(encoder.encode(JSON.stringify(result)).byteLength)
    return result
  }
  function visit(item: unknown, depth: number): unknown {
    if (++nodes > 16384 || depth > 12) invalid()
    charge(32)
    if (item === null || typeof item === 'boolean') return item
    if (typeof item === 'bigint') return money(item)
    if (typeof item === 'number') { if (!Number.isFinite(item)) invalid(); return item }
    if (typeof item === 'string') return encoded(item, 32768, true)
    if (item instanceof Date) return date(item)
    if (Array.isArray(item)) return array(item, 256).map(entry => visit(entry, depth + 1))
    const entries = Object.entries(object(item))
    if (entries.length > 256) invalid()
    return Object.fromEntries(entries.map(([key, value]) => {
      const copiedKey = encoded(key, 128)
      return [copiedKey, value === undefined ? undefined : visit(value, depth + 1)]
    }).filter(([, value]) => value !== undefined))
  }
  return visit(value, 0)
}
