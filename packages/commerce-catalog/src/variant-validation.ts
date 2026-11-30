import { ProductValidationError } from './errors.js'
import { UUID_RE } from './reads.js'
import type { VariantPrice } from './types.js'
import type { VariantInput } from './variants.js'

const MAX_MINOR = 9_223_372_036_854_775_807n
const encoder = new TextEncoder()
const unsupportedText = /[\u0000\uD800-\uDFFF]/u
const unsafeKeys = new Set(['__proto__', 'prototype', 'constructor'])

export function copyVariantPrices(input: readonly VariantPrice[]): VariantPrice[] {
  if (!Array.isArray(input) || input.length > 64) throw new ProductValidationError('prices')
  const currencies = new Set<string>()
  return Array.from(input, entry => {
    if (!entry || typeof entry !== 'object') throw new ProductValidationError('prices')
    const { currency, amount, priceMode } = entry
    if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency) || currencies.has(currency)) {
      throw new ProductValidationError('prices.currency')
    }
    if (typeof amount !== 'bigint' || amount < 0n || amount > MAX_MINOR) {
      throw new ProductValidationError('prices.amount')
    }
    if (priceMode !== 'inclusive' && priceMode !== 'exclusive') throw new ProductValidationError('prices.priceMode')
    currencies.add(currency)
    return { currency, amount, priceMode }
  })
}

/** Validate and copy JSON without invoking accessors or serializing unbounded input. */
function copyAttributes(input: Record<string, unknown>): Record<string, unknown> {
  function fail(): never { throw new ProductValidationError('attributes') }
  const isRecord = (value: object): boolean => {
    const prototype = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
  }
  if (!input || typeof input !== 'object' || Array.isArray(input) || !isRecord(input)) fail()
  let bytes = 0
  let values = 0
  const ancestors = new Set<object>()
  const reserve = (text: string): void => {
    if (text.length > 16_384 || (bytes += encoder.encode(text).byteLength) > 16_384) fail()
  }
  const quoted = (text: string): void => {
    if (text.length > 16_384 || unsupportedText.test(text)) fail()
    reserve(JSON.stringify(text))
  }
  const walk = (value: unknown, depth: number): unknown => {
    if (++values > 4096 || depth > 8) fail()
    if (value === null) { reserve('null'); return null }
    if (typeof value === 'string') { quoted(value); return value }
    if (typeof value === 'boolean') { reserve(String(value)); return value }
    if (typeof value === 'number' && Number.isFinite(value)) { reserve(JSON.stringify(value)); return value }
    if (!value || typeof value !== 'object' || ancestors.has(value)) fail()
    const object = value as object
    const array = Array.isArray(object)
    if (!array && !isRecord(object)) fail()
    const keys = Reflect.ownKeys(object)
    if (keys.length > 4097) fail()
    if (array && (object.length > 4096 || keys.length !== object.length + 1)) fail()
    ancestors.add(object)
    reserve(array ? '[]' : '{}')
    const copy: unknown[] | Record<string, unknown> = array ? [] : {}
    const dataKeys = array ? Array.from({ length: object.length }, (_, index) => String(index)) : keys
    for (let index = 0; index < dataKeys.length; index++) {
      const key = dataKeys[index]
      if (typeof key !== 'string' || unsafeKeys.has(key)) fail()
      const descriptor = Object.getOwnPropertyDescriptor(object, key)
      if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) fail()
      if (index > 0) reserve(',')
      if (!array) { quoted(key); reserve(':') }
      const child = walk(descriptor.value, depth + 1)
      if (Array.isArray(copy)) copy.push(child)
      else copy[key] = child
    }
    ancestors.delete(object)
    return copy
  }
  return walk(input, 0) as Record<string, unknown>
}

export function copyVariantInputs(input: readonly VariantInput[]): VariantInput[] {
  if (!Array.isArray(input) || input.length > 256) throw new ProductValidationError('variants')
  const ids = new Set<string>(), skus = new Set<string>()
  return Array.from(input, entry => {
    if (!entry || typeof entry !== 'object') throw new ProductValidationError('variants')
    const { id, sku, status, attributes } = entry
    if (typeof sku !== 'string' || sku.length < 1 || sku.length > 128 || sku !== sku.trim() || unsupportedText.test(sku) || skus.has(sku)) {
      throw new ProductValidationError('sku')
    }
    if (id !== undefined && (typeof id !== 'string' || !UUID_RE.test(id) || ids.has(id.toLowerCase()))) {
      throw new ProductValidationError('variantId')
    }
    if (status !== 'active' && status !== 'archived') throw new ProductValidationError('status')
    const prices = copyVariantPrices(entry.prices)
    if (status === 'active' && prices.length === 0) throw new ProductValidationError('prices')
    if (id !== undefined) ids.add(id.toLowerCase())
    skus.add(sku)
    return { ...(id === undefined ? {} : { id: id.toLowerCase() }), sku, status,
      attributes: copyAttributes(attributes), prices }
  })
}
