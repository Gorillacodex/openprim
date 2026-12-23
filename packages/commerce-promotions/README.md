# Commerce promotions

More on the package page: [openprim.net/packages/commerce-promotions](https://openprim.net/packages/commerce-promotions)

Exact discount calculation and quota enforcement, with opt-in recipient-bound management and durable checkout promises.

## Pure computation

Import `validatePromo` and `applyPromo` from `@openprim/commerce-promotions`. Discount amounts are bigint minor units, with explicit currency and funding. Classification comes from the consumer's authoritative catalog/cart mapping. Missing scope data does not match. The core does not import a cart, catalog, authentication, payment provider or framework.

## Managed promotions and checkout lifecycle

```ts
import {
  createPromotion, reservePromotion, commitPromotion, reconcilePromotion,
  promotionLifecycleSchema, pushPromotionLifecycleSchema,
  type PromotionCheckoutReader,
} from '@openprim/commerce-promotions/lifecycle'

// Register the module's schema in the host's combined schema and migrations.
// The host authenticates the caller and derives this namespace; do not accept it from JSON.
const owner = { vendorId: null }
const campaign = await db.transaction(tx => createPromotion(tx, owner, {
  operationId: 'referral-welcome-2026',
  definition: {
    code: 'WELCOME', kind: 'percentage', valueBps: 1000,
    scope: { kind: 'all' }, eligibility: { allowlistOnly: true, firstPurchaseOnly: true },
    active: true, perUserCap: 1,
  },
  recipientUserIds: [authenticatedBuyerId],
}))

// reader is a transaction-scoped SQL adapter over YOUR checkout/buyer tables.
// It must lock the buyer eligibility identity, then the original checkout snapshot.
const reservation = await db.transaction(tx => reservePromotion(tx, reader, {
  checkoutId, userId: authenticatedBuyerId, vendorId: null,
  code: campaign.promotion.code, holdSeconds: 900,
}))

// Before calling the payment provider, persist source commitment AND this transition
// in the same outer transaction. Do not use a frontend 'paid' or 'committed' flag.
await db.transaction(async tx => {
  await hostCommitCheckout(tx, checkoutId)
  await commitPromotion(tx, reader, reservation)
})

// Provider I/O happens outside that transaction. Later verified payment/cancellation
// updates source state and reconciles the same immutable promise in one transaction.
await db.transaction(async tx => {
  await hostPersistVerifiedPaymentOutcome(tx, checkoutId, outcome)
  await reconcilePromotion(tx, reader, reservation)
})
```

`PromotionCheckoutReader<S>` reads through the supplied active transaction. It returns the original pre-discount cart, the owning buyer, actual source state and eligibility. It never performs provider I/O. All operations that change buyer-first-purchase eligibility must share its buyer lock. When checking first purchase, exclude this checkout and count other committed or paid purchases, including refunded purchases. Existing committed reservations do not lose their original discount on a later replay.

One checkout reserves one quota unit, even across several sellers. Vendor-owned promotions can discount only that vendor's lines and cannot select platform funding. Allowed recipients are stored and checked by this module; request-supplied allowlist flags cannot grant eligibility. Reusing a create operation or checkout identity with changed economics is a typed conflict. Same-intent retry returns the original reservation without repricing, renewal or extra quota.

State transitions distinguish `reserved`, `committed`, `consumed` and `released`. An expired quote may be released only while its source is still uncommitted, or after definitive cancellation. An unknown or committed payment outcome retains quota. A paid purchase consumes the original claim, not a second one. Refunds do not replenish consumed promotions. `listExpiredPromotionReservations` is a bounded read-only work selector; use the existing jobs system to reconcile each returned identity and report failures.

Creation and policy replacement use complete validated definitions. Once any reservation has existed, policy and recipients are frozen; a new benefit requires a new promotion. `setPromotionActive` independently controls future reservations without invalidating old promises. Owner-scoped administrative reads return recipients only in the authorized namespace.

Every mutation requires an authentic `@openprim/db` transaction. Nested savepoints roll back partial quota or recipient writes. That transaction also refuses the entire outer commit after any rejected nested operation, even if caught. Propagate the capability error from the transaction callback and handle it outside; catching a mutation failure does not authorize committing other work. Consumers branch on `isPromotionLifecycleError`, not cross-package `instanceof`. Errors omit raw SQL and customer/provider payloads.

## Existing installations

Run the core schema upgrade before the optional lifecycle migration, or register both owned schemas with the host migration pipeline. Legacy promotions retain their IDs, codes and counters; their operation metadata is null. The old `recordRedemption` remains for those legacy records. It rejects managed promotions because using it there would bypass recipient and checkout-promise enforcement. No legacy rows are silently adopted as a modern campaign.

The optional capability does not verify a live tax provider, charge a buyer, approve a seller, authenticate a guest or run a scheduler. Those boundaries are supplied by the consuming application and must be tested through the actual checkout integration. The native public-export proof in `tools/promotion-lifecycle-smoke.mjs` exercises real PostgreSQL lock contention and an authoritative fixture source; it is not a production marketplace acceptance test.

### Sealing an incentive promise

The optional lifecycle entrypoint exports `sealPromotionPolicy(tx, { vendorId, promoId })`.
Call it in the same transaction as `createPromotion` when another module promises a
recipient an incentive before any checkout exists. The returned `ManagedPromotion`
includes `sealedAt: Date | null`. A first seal fixes the current economic policy and
recipient list; repeated calls keep the original timestamp. `replacePromotion` refuses
sealed campaigns even with no reservations or usage. `setPromotionActive` still controls
future use without changing that policy or invalidating an already committed reservation.
There is no unseal operation. Apply the owning schema upgrade before the new runtime;
legacy campaigns remain unsealed and retain their original quotas and creation identity.
