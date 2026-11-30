import { EvaluationError, type EvaluationErrorCode } from './evaluation-errors.js'

export type JsonBounds = { maxBytes: number; maxDepth: number; maxNodes: number }
const encoder = new TextEncoder()

/** Deterministic, bounded JSON without invoking getters, toJSON or prototypes. */
export function encodeEvaluationJson(value: unknown, bounds: JsonBounds, code: EvaluationErrorCode = 'invalid_request'): string {
  const chunks: string[] = []
  const ancestors = new Set<object>()
  let bytes = 0
  let nodes = 0
  function fail(): never { throw new EvaluationError(code) }
  const append = (text: string) => {
    if (text.length > bounds.maxBytes || (bytes += encoder.encode(text).byteLength) > bounds.maxBytes) fail()
    chunks.push(text)
  }
  const string = (text: string) => {
    if (text.length > bounds.maxBytes) fail()
    append(JSON.stringify(text))
  }
  const visit = (v: unknown, depth: number): void => {
    if (++nodes > bounds.maxNodes || depth > bounds.maxDepth) fail()
    if (v === null) { append('null'); return }
    if (typeof v === 'string') { string(v); return }
    if (typeof v === 'boolean') { append(v ? 'true' : 'false'); return }
    if (typeof v === 'number' && Number.isFinite(v)) { append(JSON.stringify(v)); return }
    if (typeof v !== 'object' || v === null || ancestors.has(v)) fail()
    const object = v as object
    const keys = Reflect.ownKeys(object)
    if (keys.length > bounds.maxNodes || keys.some(key => typeof key !== 'string')) fail()
    ancestors.add(object)
    if (Array.isArray(object)) {
      if (Object.getPrototypeOf(object) !== Array.prototype || object.length > bounds.maxNodes || keys.length !== object.length + 1) fail()
      append('[')
      for (let i = 0; i < object.length; i++) {
        const descriptor = Object.getOwnPropertyDescriptor(object, String(i))
        if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) fail()
        if (i) append(',')
        visit(descriptor!.value, depth + 1)
      }
      append(']')
    } else {
      const prototype = Object.getPrototypeOf(object)
      if (prototype !== null && prototype !== Object.prototype) fail()
      append('{')
      const ordered = (keys as string[]).sort()
      for (let i = 0; i < ordered.length; i++) {
        const key = ordered[i]!
        const descriptor = Object.getOwnPropertyDescriptor(object, key)!
        if (!('value' in descriptor) || !descriptor.enumerable) fail()
        if (i) append(',')
        string(key)
        append(':')
        visit(descriptor.value, depth + 1)
      }
      append('}')
    }
    ancestors.delete(object)
  }
  visit(value, 0)
  return chunks.join('')
}

/** Native JSON parsing, preceded by a bounded duplicate-key/structure scan. */
export function parseEvaluationJson(text: string, bounds: JsonBounds): unknown {
  function fail(): never { throw new EvaluationError('invalid_response') }
  if (text.length > bounds.maxBytes || encoder.encode(text).byteLength > bounds.maxBytes) fail()
  let at = 0
  let nodes = 0
  const space = () => { while (at < text.length && /[\t\r\n ]/.test(text[at]!)) at++ }
  const string = (): string => {
    const start = at++
    while (at < text.length) {
      const char = text[at++]
      if (char === '\\') { at++; continue }
      if (char === '"') {
        try { return JSON.parse(text.slice(start, at)) as string }
        catch { return fail() }
      }
    }
    return fail()
  }
  const value = (depth: number): void => {
    if (++nodes > bounds.maxNodes || depth > bounds.maxDepth) fail()
    space()
    const char = text[at]
    if (char === '"') { string(); return }
    if (char === '{') {
      at++; space()
      const keys = new Set<string>()
      if (text[at] === '}') { at++; return }
      for (;;) {
        space()
        if (text[at] !== '"') fail()
        const key = string()
        if (keys.has(key) || ++nodes > bounds.maxNodes) fail()
        keys.add(key)
        space()
        if (text[at++] !== ':') fail()
        value(depth + 1)
        space()
        const separator = text[at++]
        if (separator === '}') return
        if (separator !== ',') fail()
      }
    }
    if (char === '[') {
      at++; space()
      if (text[at] === ']') { at++; return }
      for (;;) {
        value(depth + 1); space()
        const separator = text[at++]
        if (separator === ']') return
        if (separator !== ',') fail()
      }
    }
    const start = at
    while (at < text.length && !/[\t\r\n ,\]}]/.test(text[at]!)) at++
    try {
      const scalar: unknown = JSON.parse(text.slice(start, at))
      if (!(scalar === null || typeof scalar === 'boolean' || (typeof scalar === 'number' && Number.isFinite(scalar)))) fail()
    } catch { fail() }
  }
  value(0); space()
  if (at !== text.length) fail()
  try { return JSON.parse(text) as unknown }
  catch { return fail() }
}
