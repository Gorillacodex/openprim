/** Recipient-bound management and durable checkout promises over the existing promotion engine. */
export { createPromotion, replacePromotion, setPromotionActive, sealPromotionPolicy } from './lifecycle/management.js'
export { getPromotion, listPromotions, getPromotionReservation, listExpiredPromotionReservations } from './lifecycle/readers.js'
export { reservePromotion } from './lifecycle/reserve.js'
export { commitPromotion, releasePromotion, reconcilePromotion } from './lifecycle/resolve.js'
export { pushPromotionLifecycleSchema } from './lifecycle/migrate.js'
export { promoRecipient, promoReservation, promoReservationLine, promotionLifecycleSchema } from './lifecycle/schema.js'
export type { PromotionLifecycleSchema } from './lifecycle/schema.js'
export { PromotionLifecycleError, isPromotionLifecycleError } from './lifecycle/errors.js'
export type { PromotionLifecycleErrorCode } from './lifecycle/errors.js'
export type { PromotionOwner, PromotionTarget, PromotionDefinition, CreatePromotionInput, ReplacePromotionInput,
  ManagedPromotion, PromotionCursor, PromotionReservationCursor, PromotionPage, ListPromotionsInput,
  ListExpiredPromotionReservationsInput, ExpiredPromotionReservationsPage, PromotionCheckoutState,
  PromotionCheckoutFacts, PromotionCheckoutReader, PromotionCheckoutIdentity, ReservePromotionInput,
  PromotionReservationTarget, PromotionReservationState, PromotionReservation, PromotionRejectionReason } from './lifecycle/types.js'
