/**
 * commerce-storefront blueprint · wiring seam for `@platform-modules/commerce-orders`.
 */
import {
  createOrder,
  getOrderById,
  listOrders,
  markPaid,
  markUnfulfillable,
  pushSchema,
  type OrdersSchema,
} from '@platform-modules/commerce-orders'
import type { Querier } from '@platform-modules/db'

export type OrdersDb = Querier<OrdersSchema>

export type StorefrontOrders = {
  db: OrdersDb
  createOrder: typeof createOrder
  listOrders: typeof listOrders
  getOrderById: typeof getOrderById
  markPaid: typeof markPaid
  markUnfulfillable: typeof markUnfulfillable
}

export async function createStorefrontOrders(db: OrdersDb): Promise<StorefrontOrders> {
  await pushSchema(db)
  return {
    db,
    createOrder: (tx, input) => createOrder(tx, input),
    listOrders: (q, filter) => listOrders(q, filter),
    getOrderById: (q, orderId, opts) => getOrderById(q, orderId, opts),
    markPaid: (tx, orderId, chargeRef) => markPaid(tx, orderId, chargeRef),
    markUnfulfillable: (tx, orderId, reason) => markUnfulfillable(tx, orderId, reason),
  }
}
