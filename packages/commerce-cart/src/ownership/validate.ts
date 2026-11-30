import type { Cart, CartAction, PriceSnapshot } from '../types.js'
import type { OwnedCartMutation, OwnedCartScope } from './types.js'
import { invalid } from './errors.js'

const encoder = new TextEncoder()
export const MAX_MINOR = 9_223_372_036_854_775_807n
export const MAX_REVISION = 2_147_483_647
export function record(value: unknown, fields: readonly string[], field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid(field)
  const keys = Reflect.ownKeys(value)
  if (keys.some(key => typeof key !== 'string' || !fields.includes(key))) invalid(field)
  for (const key of keys) if (!Object.hasOwn(Object.getOwnPropertyDescriptor(value, key)!, 'value')) invalid(field)
  return value as Record<string, unknown>
}
function text(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || !value.length || value.length > max || value.trim() !== value
    || /[\x00-\x1f\x7f\ud800-\udfff]/u.test(value)) invalid(field)
  return value
}
export function key(value: unknown, field: string, max: number): string {
  const result = text(value, field, max)
  if (!/^[A-Za-z0-9_-]+$/.test(result)) invalid(field)
  return result
}
export function uuid(value: unknown, field: string): string {
  const result = text(value, field, 36)
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(result)) invalid(field)
  return result.toLowerCase()
}
function currency(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Z]{3}$/.test(value)) invalid('currency')
  return value
}
export function integer(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) invalid(field)
  return value
}
function money(value: unknown): bigint {
  if (typeof value !== 'bigint' || value < 0n || value > MAX_MINOR) invalid('amount')
  return value
}
function price(value: unknown): PriceSnapshot {
  const row = record(value, ['amount', 'currency', 'priceMode'], 'price')
  if (row.priceMode !== 'inclusive' && row.priceMode !== 'exclusive') invalid('priceMode')
  return { amount: money(row.amount), currency: currency(row.currency), priceMode: row.priceMode }
}
function vendor(value: unknown): string | null { return value === undefined || value === null ? null : text(value, 'vendorId', 512) }
export function scope(value: unknown): OwnedCartScope {
  const row = record(value, ['ownerRef', 'scopeKey', 'currency'], 'scope')
  return { ownerRef: text(row.ownerRef, 'ownerRef', 512), scopeKey: key(row.scopeKey, 'scopeKey', 64), currency: currency(row.currency) }
}
function action(value: unknown): CartAction {
  const variant = record(value, ['type', 'variantId', 'qty', 'price', 'vendorId', 'lineId'], 'action')
  switch (variant.type) {
    case 'addLine': {
      const row = record(value, ['type', 'variantId', 'qty', 'price', 'vendorId'], 'action')
      return { type: 'addLine', variantId: uuid(row.variantId, 'variantId'), qty: integer(row.qty, 'qty', 1, MAX_REVISION),
        price: price(row.price), vendorId: vendor(row.vendorId) }
    }
    case 'setQty': {
      const row = record(value, ['type', 'lineId', 'qty'], 'action')
      return { type: 'setQty', lineId: uuid(row.lineId, 'lineId'), qty: integer(row.qty, 'qty', 1, MAX_REVISION) }
    }
    case 'removeLine': {
      const row = record(value, ['type', 'lineId'], 'action')
      return { type: 'removeLine', lineId: uuid(row.lineId, 'lineId') }
    }
    case 'clear': record(value, ['type'], 'action'); return { type: 'clear' }
    default: return invalid('action')
  }
}
export function mutation(value: unknown): OwnedCartMutation {
  const row = record(value, ['operationId', 'expectedRevision', 'action'], 'input')
  return { operationId: key(row.operationId, 'operationId', 128), expectedRevision: integer(row.expectedRevision, 'expectedRevision', 0, MAX_REVISION - 1), action: action(row.action) }
}
/** Validate the original native reducer/store result; arithmetic remains exclusively in cartReduce. */
export function cart(value: Cart, expectedId: string, expectedCurrency: string): Cart {
  if (uuid(value.id, 'cartId') !== expectedId || !Array.isArray(value.lines) || value.lines.length > 128) invalid('cart')
  const ids = new Set<string>(), variants = new Set<string>()
  for (const line of value.lines) {
    const id = uuid(line?.lineId, 'lineId'), variant = uuid(line.variantId, 'variantId')
    if (ids.has(id) || variants.has(variant)) invalid('lines')
    ids.add(id); variants.add(variant)
    integer(line.qty, 'qty', 1, MAX_REVISION)
    const amount = price(line.price); vendor(line.vendorId)
    if (amount.currency !== expectedCurrency) invalid('currency')
  }
  money(value.subtotal)
  if (value.currency !== (value.lines.length ? expectedCurrency : '') || (!value.lines.length && value.subtotal !== 0n)) invalid('currency')
  return value
}
export function serialize(value: unknown): string { return JSON.stringify(value, (_key, item: unknown) => typeof item === 'bigint' ? item.toString() : item) }
export function sameCart(left: Cart, right: Cart): boolean {
  const snapshot = (value: Cart) => ({ ...value, lines: [...value.lines].sort((a, b) => a.lineId < b.lineId ? -1 : a.lineId > b.lineId ? 1 : 0) })
  return serialize(snapshot(left)) === serialize(snapshot(right))
}
export async function hash(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(serialize(value)))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}
export async function lockKey(value: OwnedCartScope): Promise<bigint> {
  const digest = await hash(['commerce-cart:ownership:v1', value.ownerRef, value.scopeKey])
  return BigInt.asIntN(64, BigInt(`0x${digest.slice(0, 16)}`))
}
