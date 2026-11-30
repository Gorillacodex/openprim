import { idempotencyKey } from '@platform-modules/billing'

/** Internal account receipts cannot be mistaken for provider references. */
export function internalAccountPaymentRef(orderId: string): string { return idempotencyKey(['order-account', orderId]) }
export function internalAccountRefundRef(refundId: string): string { return idempotencyKey(['order-account-refund', refundId]) }
