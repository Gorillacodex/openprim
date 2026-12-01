/**
 * commerce-storefront blueprint · wiring seam for `@openprim/commerce-inventory`.
 */
import {
  consume,
  getAvailability,
  pushSchema,
  release,
  reserve,
  setInventory,
  type InventorySchema,
} from '@openprim/commerce-inventory'
import type { Querier } from '@openprim/db'

export type InventoryDb = Querier<InventorySchema>

export type StorefrontInventory = {
  db: InventoryDb
  setInventory: typeof setInventory
  reserve: typeof reserve
  consume: typeof consume
  release: typeof release
  getAvailability: typeof getAvailability
}

export async function createStorefrontInventory(db: InventoryDb): Promise<StorefrontInventory> {
  await pushSchema(db)
  return {
    db,
    setInventory: (tx, item) => setInventory(tx, item),
    reserve: (tx, args) => reserve(tx, args),
    consume: (tx, args) => consume(tx, args),
    release: (tx, args) => release(tx, args),
    getAvailability: (q, skuId) => getAvailability(q, skuId),
  }
}
