import type { PostgresTransaction } from '@platform-modules/db'
import type { DiscountableCart, DiscountResult, Promo, PromoRejectReason } from '../types.js'
import type { PromotionLifecycleSchema } from './schema.js'

export interface PromotionOwner { vendorId: string | null }
export interface PromotionTarget extends PromotionOwner { promoId: string }
export type PromotionDefinition = Omit<Promo, 'id' | 'vendorId' | 'funder'>
export interface CreatePromotionInput {
  operationId: string
  definition: PromotionDefinition
  recipientUserIds: readonly string[]
}
export interface ReplacePromotionInput { definition: PromotionDefinition; recipientUserIds: readonly string[] }
export interface ManagedPromotion { promotion: Promo; recipientUserIds: string[]; uses: number; sealedAt: Date | null }
export interface PromotionCursor { createdAt: Date; id: string }
export interface PromotionReservationCursor { expiresAt: Date; id: string }
export interface PromotionPage { items: ManagedPromotion[]; nextCursor: PromotionCursor | null }
export interface ListPromotionsInput { limit: number; cursor?: PromotionCursor }
export interface ListExpiredPromotionReservationsInput { limit: number; cursor?: PromotionReservationCursor }
export interface ExpiredPromotionReservationsPage { items: PromotionReservationTarget[]; nextCursor: PromotionReservationCursor | null }

export type PromotionCheckoutState = 'draft' | 'committed' | 'paid' | 'cancelled' | 'unknown'
export interface PromotionCheckoutFacts {
  checkoutId: string
  userId: string | null
  cart: DiscountableCart
  state: PromotionCheckoutState
  isFirstPurchase: boolean
  isMember: boolean
}
/** Host SQL adapter: locks the authoritative checkout/buyer identity in this transaction. No provider I/O. */
export interface PromotionCheckoutReader<S extends PromotionLifecycleSchema> {
  readCheckout(tx: PostgresTransaction<S>, checkoutId: string): Promise<PromotionCheckoutFacts | null>
}
export interface PromotionCheckoutIdentity { checkoutId: string; userId: string | null }
export interface ReservePromotionInput extends PromotionCheckoutIdentity, PromotionOwner {
  code: string
  holdSeconds: number
}
export interface PromotionReservationTarget extends PromotionCheckoutIdentity { reservationId: string }
export type PromotionReservationState = 'reserved' | 'committed' | 'consumed' | 'released'
export interface PromotionReservation extends PromotionReservationTarget, PromotionOwner {
  promoId: string
  currency: string
  state: PromotionReservationState
  expiresAt: Date
  discount: DiscountResult
}
export type PromotionRejectionReason = PromoRejectReason | 'authentication_required' | 'no_discount' | 'checkout_not_draft'
