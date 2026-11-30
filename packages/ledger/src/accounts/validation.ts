import { AccountError } from './errors.js'
import type { AccountEntryKind, AccountTarget } from './types.js'

export const MAX_MINOR = 9_223_372_036_854_775_807n
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const BAD_TEXT = /[\u0000\ud800-\udfff]/u
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/
const kinds: readonly AccountEntryKind[] = ['credit', 'reversal', 'reservation', 'restoration', 'authorization']

export function object(value: unknown): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AccountError('ACCOUNT_INVALID_INPUT')
}
export function text(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || value.length > max || value.trim().length === 0 || BAD_TEXT.test(value)) throw new AccountError('ACCOUNT_INVALID_INPUT', field)
  return value
}
export function uuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new AccountError('ACCOUNT_INVALID_INPUT', field)
  return value.toLowerCase()
}
export function identifier(value: unknown, field: string): string {
  if (typeof value !== 'string' || !IDENTIFIER.test(value)) throw new AccountError('ACCOUNT_INVALID_INPUT', field)
  return value
}
export function currency(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Z]{3}$/.test(value)) throw new AccountError('ACCOUNT_INVALID_INPUT', 'currency')
  return value
}
export function amount(value: unknown): bigint {
  if (typeof value !== 'bigint' || value <= 0n || value > MAX_MINOR) throw new AccountError('ACCOUNT_INVALID_INPUT', 'amountMinor')
  return value
}
export function date(value: unknown, field: string): Date {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime()) || value.getUTCFullYear() < 1 || value.getUTCFullYear() > 9999) throw new AccountError('ACCOUNT_INVALID_INPUT', field)
  return new Date(value.getTime())
}
export function copyTarget(input: AccountTarget): AccountTarget {
  object(input)
  return { accountId: uuid(input.accountId, 'accountId'), ownerRef: text(input.ownerRef, 'ownerRef', 512) }
}
export function capacity(value: bigint): void {
  if (value < 0n || value > MAX_MINOR) throw new AccountError('ACCOUNT_CAPACITY')
}
export function one<T>(rows: readonly T[]): T {
  if (rows.length !== 1 || rows[0] === undefined) throw new AccountError('ACCOUNT_INVARIANT')
  return rows[0]
}

/** The single account journal key builder: stable, bounded tuple, not concatenated user data. */
export function buildAccountEntryKey(accountId: string, kind: AccountEntryKind, resourceId: string, operationId: string): string {
  const account = uuid(accountId, 'accountId')
  const resource = uuid(resourceId, 'resourceId')
  const operation = text(operationId, 'operationId', 200)
  if (!kinds.includes(kind)) throw new AccountError('ACCOUNT_INVALID_INPUT', 'kind')
  return `ledger-account:v1:${JSON.stringify([account, kind, resource, operation])}`
}
