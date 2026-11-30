import { idempotencyKey } from '@platform-modules/billing'
import type { PurchaseChange } from './types.js'
import { hash } from './validate.js'

export { buildChargeKey } from '../charge-key.js'
export function purchaseOrderKey(purchaseId: string): string { return idempotencyKey(['purchase', purchaseId]) }
export function stockHolder(purchaseId: string): string { return idempotencyKey(['purchase-stock', purchaseId]) }
export function creditReservationKey(purchaseId: string): string { return idempotencyKey(['purchase-credit', purchaseId]) }
export function creditCancellationKey(purchaseId: string): string { return idempotencyKey(['purchase-cancel', purchaseId]) }
export function deliveryItemId(vendorId: string): string { return `delivery_${vendorId}` }
export function shipmentOperation(vendorId: string): string { return `purchase_${vendorId}` }
export async function eventStepId(event: PurchaseChange): Promise<string> { return idempotencyKey(['purchase-event', await hash(event)]) }
export async function confirmationReference(shipments: { id: string; confirmedAt: Date }[]): Promise<string> {
  return idempotencyKey(['purchase-confirmed', await hash(shipments.slice().sort((a, b) => a.id.localeCompare(b.id)))])
}
