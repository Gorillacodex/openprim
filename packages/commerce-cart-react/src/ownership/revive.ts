import { cartReduce } from '@platform-modules/commerce-cart'
import type { OwnedCart } from '@platform-modules/commerce-cart/ownership'
import { reviveCart } from '../revive.js'
import { invalid } from './errors.js'
import * as v from './value.js'

/** Native parser/reducer owns cart representation and subtotal; the binding validates its envelope. */
export function reviveOwnedCart(value: unknown): OwnedCart {
  try {
    v.bounded(value)
    const row = v.object(value), source = v.object(row.cart)
    const ownerRef = v.text(row.ownerRef, 512), scopeKey = v.key(row.scopeKey, 64), currency = v.currency(row.currency)
    const revision = v.integer(row.revision), id = v.uuid(source.id)
    if (!Array.isArray(source.lines)) invalid()
    const lineIds = new Set<string>(), variantIds = new Set<string>()
    for (const raw of source.lines) {
      const line = v.object(raw), price = v.object(line.price)
      const lineId = v.uuid(line.lineId), variantId = v.uuid(line.variantId)
      if (lineIds.has(lineId) || variantIds.has(variantId) || v.currency(price.currency) !== currency) invalid()
      lineIds.add(lineId); variantIds.add(variantId)
      v.integer(line.qty); v.money(price.amount)
      if (line.vendorId !== null) v.text(line.vendorId, 512)
    }
    const subtotal = v.money(source.subtotal), cart = reviveCart(source)
    cart.id = id
    for (const line of cart.lines) { line.lineId = v.uuid(line.lineId); line.variantId = v.uuid(line.variantId) }
    if (!cart.lines.length) {
      if (cart.currency !== '' || subtotal !== 0n) invalid()
    } else {
      if (cart.currency !== currency) invalid()
      const first = cart.lines[0]!
      const checked = cartReduce(cart, { type: 'setQty', lineId: first.lineId, qty: first.qty })
      if (checked.subtotal !== subtotal) invalid()
    }
    return { ownerRef, scopeKey, currency, revision, cart }
  } catch { return invalid() }
}
