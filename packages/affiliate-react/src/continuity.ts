import type { ProgramWorkspace } from './types.js'
import { invalid } from './errors.js'
import { serialized } from './value.js'

function same<T>(before: T[], after: T[], id: (value: T) => string, immutable: (value: T) => unknown): void {
  const originals = new Map(before.map(value => [id(value), serialized(immutable(value))]))
  for (const value of after) {
    const original = originals.get(id(value))
    if (original !== undefined && original !== serialized(immutable(value))) invalid()
  }
}
/** Server pages may change membership/order, but an already-observed ID cannot acquire a different original identity. */
export function assertWorkspaceContinuity(before: ProgramWorkspace | null, after: ProgramWorkspace): void {
  if (!before) return
  if (before.ownerUserId !== after.ownerUserId) invalid()
  same(before.links.items, after.links.items, value => value.id,
    value => [value.ownerUserId, value.programKey, value.kind, value.code, value.targetPath, value.createdAt])
  same(before.balances, after.balances, value => value.account.id,
    value => [value.account.ownerRef, value.account.purpose, value.account.kind, value.account.currency, value.account.createdAt])
  same(before.conversions.items, after.conversions.items, value => value.id,
    value => [value.checkoutId, value.programKey, value.kind, value.beneficiaryUserId, value.currency, value.nominalMinor, value.createdAt])
  same(before.welcomes, after.welcomes, value => value.id,
    value => [value.userId, value.beneficiaryUserId, value.programKey, value.currency, value.amountMinor, value.expiresAt, value.createdAt])
  same(before.payouts, after.payouts, value => value.payoutId,
    value => [value.funding, value.provider, value.recipient, value.amountMinor, value.currency])
  for (const prior of before.payouts) {
    const next = after.payouts.find(value => value.payoutId === prior.payoutId)
    if (next && ['paid', 'failed', 'cancelled'].includes(prior.state)
      && (next.state !== prior.state || next.providerRef !== prior.providerRef || next.errorCode !== prior.errorCode)) invalid()
  }
}
