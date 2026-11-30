import type { CartAction, PriceSnapshot } from '@platform-modules/commerce-cart'
import type { OwnedCartScope } from '@platform-modules/commerce-cart/ownership'
import type { OwnedCartCommand } from './types.js'
import { invalid } from './errors.js'
import * as v from './value.js'

export function capturedScope(value: unknown): OwnedCartScope {
  v.bounded(value)
  const row = v.object(value, ['ownerRef', 'scopeKey', 'currency'])
  return { ownerRef: v.text(row.ownerRef, 512), scopeKey: v.key(row.scopeKey, 64), currency: v.currency(row.currency) }
}
function price(value: unknown): PriceSnapshot {
  const row = v.object(value, ['amount', 'currency', 'priceMode'])
  if (typeof row.amount !== 'bigint' || (row.priceMode !== 'inclusive' && row.priceMode !== 'exclusive')) invalid()
  return { amount: v.money(row.amount), currency: v.currency(row.currency), priceMode: row.priceMode }
}
function action(value: unknown): CartAction {
  const input = v.object(value)
  switch (input.type) {
    case 'clear': v.object(value, ['type']); return { type: 'clear' }
    case 'removeLine': v.object(value, ['type', 'lineId']); return { type: 'removeLine', lineId: v.uuid(input.lineId) }
    case 'setQty': v.object(value, ['type', 'lineId', 'qty']); return { type: 'setQty', lineId: v.uuid(input.lineId), qty: v.integer(input.qty) }
    case 'addLine': {
      const row = v.object(value, ['type', 'variantId', 'qty', 'price', 'vendorId'])
      const vendorId = row.vendorId === undefined || row.vendorId === null ? row.vendorId : v.text(row.vendorId, 512)
      return { type: 'addLine', variantId: v.uuid(row.variantId), qty: v.integer(row.qty), price: price(row.price),
        ...(vendorId === undefined ? {} : { vendorId }) }
    }
    default: return invalid()
  }
}
export function capturedCommand(value: unknown): OwnedCartCommand {
  v.bounded(value)
  const row = v.object(value, ['operationId', 'action'])
  return { operationId: v.key(row.operationId, 128), action: action(row.action) }
}
