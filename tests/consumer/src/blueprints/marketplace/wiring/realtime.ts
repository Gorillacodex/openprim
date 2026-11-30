/**
 * marketplace blueprint · COMPOSE-DISTINCT seam — the order-settled realtime envelope.
 *
 * realtime's CORE barrel is TYPE-ONLY (the isomorphic wire contract); the built `/server`
 * Durable-Object/Queue delivery is Workers-locked and host-wired — out of this blueprint's scope. So
 * this NAMES the host-owned seam, it
 * does not deliver; the composition test asserts the ENVELOPE is well-formed, never that it arrives.
 *
 * SECURITY CONTRAST vs community's `postPublishedEvent` (the reason this is compose-distinct, not a
 * reuse): a community post is PUBLIC, so its envelope sets NO `targetUserId` ⇒ scope-wide fan-out to
 * the whole feed. An order-settled notice is PRIVATE to the seller — their earnings are no one else's
 * business — so this envelope SETS `targetUserId: sellerId`. Per the module's own contract
 * (`RealtimeEvent.targetUserId`: "set ⇒ user-scoped delivery only"), that single field is the
 * difference between a private payout notice and a public broadcast. Getting it wrong leaks one
 * seller's revenue to every connected client — exactly the trust-boundary the hard floor protects.
 */
import type { RealtimeEvent } from '@platform-modules/realtime'

export type OrderSettledPayload = {
  orderId: string
  productId: string
  /** What the seller earned on this sale (agorot) — private to them. */
  sellerNet: string
}
export type OrderSettledEvent = RealtimeEvent<'order.settled', OrderSettledPayload>

/**
 * Build the seller-private envelope the host publishes to the seller's live dashboard connection.
 * `scope` is the seller's private channel; `targetUserId` PINS delivery to the seller alone. `id` and
 * `timestamp` are caller-supplied so this stays pure (the host stamps a UUID + ISO time from request
 * context — no Date.now/randomUUID at the seam).
 */
export function orderSettledEvent(args: {
  id: string
  sellerId: string
  timestamp: string
  payload: OrderSettledPayload
}): OrderSettledEvent {
  return {
    id: args.id,
    type: 'order.settled',
    scope: `seller:${args.sellerId}`,
    targetUserId: args.sellerId, // SECURITY: private payout notice — user-scoped delivery only
    payload: args.payload,
    timestamp: args.timestamp,
  }
}
