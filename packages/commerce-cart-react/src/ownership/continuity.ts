import type { Cart } from '@platform-modules/commerce-cart'
import type { OwnedCart, OwnedCartScope } from '@platform-modules/commerce-cart/ownership'
import { reviveOwnedCart } from './revive.js'
import { invalid } from './errors.js'

function facts(value: Cart): string {
  return JSON.stringify([value.id, value.currency, value.subtotal, [...value.lines]
    .sort((a, b) => a.lineId < b.lineId ? -1 : a.lineId > b.lineId ? 1 : 0)
    .map(line => [line.lineId, line.variantId, line.qty, line.price.amount, line.price.currency, line.price.priceMode, line.vendorId])],
  (_key, item: unknown) => typeof item === 'bigint' ? item.toString() : item)
}
export function checkedData(value: unknown, scope: OwnedCartScope, prior: OwnedCart | null, mutation: boolean): OwnedCart | null {
  if (value === null) { if (mutation || prior !== null) invalid(); return null }
  const next = reviveOwnedCart(value)
  if (next.ownerRef !== scope.ownerRef || next.scopeKey !== scope.scopeKey || next.currency !== scope.currency) invalid()
  if (prior && (next.cart.id !== prior.cart.id || next.revision < prior.revision
    || (next.revision === prior.revision && facts(next.cart) !== facts(prior.cart)))) invalid()
  return next
}
