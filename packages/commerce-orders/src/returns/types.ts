import type { RefundRequest, RefundResult } from '@platform-modules/billing'
import type { Actor } from '../types.js'

export type ReturnStatus =
  | 'requested'
  | 'approved'
  | 'in_transit'
  | 'received'
  | 'refunded'
  | 'rejected'

export type RefundLine = {
  orderLineId: string
  qty: number
  amount: bigint
}

export type ReturnState = {
  status: ReturnStatus
  orderId: string
  lines: RefundLine[]
}

export type ReturnCommand =
  | { type: 'buyer.request'; actor: Actor }
  | { type: 'buyer.cancel'; actor: Actor }
  | { type: 'vendor.approve'; actor: Actor }
  | { type: 'vendor.reject'; actor: Actor }
  | { type: 'admin.override'; to: ReturnStatus; actor: Actor }
  | { type: 'carrier.received'; actor: Actor }
  | { type: 'sla.autoApprove'; actor: Actor }

export type ReturnEvent =
  | { type: 'return.requested' }
  | { type: 'return.approved' }
  | { type: 'return.rejected' }
  | { type: 'return.cancelled' }
  | { type: 'return.in_transit' }
  | { type: 'return.received' }
  | { type: 'return.refunded' }
  | { type: 'return.overridden'; to: ReturnStatus }

export type RefundPort = (req: RefundRequest) => Promise<RefundResult>

export type { RefundRequest, RefundResult }
