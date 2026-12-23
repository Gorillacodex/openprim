# `@openprim/billing`

More on the package page: [openprim.net/packages/billing](https://openprim.net/packages/billing)

## Morning

Call `getProvider('morning', { apiUser, apiPass, webhookSecret, baseUrl })`; the core factory
registers the built-in adapter. Production uses
`https://api.greeninvoice.co.il/api/v1`; sandbox uses
`https://sandbox.d.greeninvoice.co.il/api/v1`.

Pass host URLs through `request.morning.successUrl`, `failureUrl`, and `notifyUrl`.
On `requires_redirect`, navigate the buyer to `redirectUrl`; do not mark the order paid.
Configure Morning's `payment/received` webhook to reach the host endpoint, preserving the
raw body and all `x-webhook-*` headers. Feed it through `ingestWebhook`; the authenticated
settlement webhook recovers `chargeKey` and is the only path that confirms settlement.
Morning creates the paid document automatically, so `emitsInvoiceOnCharge` is `true`.

Morning has no documented refund API. Catch `isUnsupportedOperation(error)` and show a
refund-unavailable/manual-support state; never report a successful reversal.

### Observe an original Stripe payment without creating one

`readOriginalStripeCharge(stripeClient, {chargeKey, providerRef, amountMinor, currency, livemode})`
on `/stripe` retrieves the original known PaymentIntent, or performs one bounded exact-key
search and then retrieves the unique candidate. All tuple inputs must come from the host's
original server-owned payment source. It returns `not_observed` or validated provider facts;
missing or ambiguous observations never authorize another create. API failures are typed
redacted errors. The operation invokes no Stripe mutation.

`createdAt` is the provider object's creation timestamp, not payment settlement time. The
host must use its separately verified settlement evidence. `clientSecret` appears only for
actionable original intents; handle it as sensitive buyer-only confirmation data, never log
it, put it in a URL or save it in public evidence. Offline SDK tests do not establish live
provider readiness or configured sandbox acceptance.

### Stripe platform-charge refund routing

For a platform PaymentIntent with separately reviewed beneficiary payouts, construct the
existing Stripe adapter with `refundRouting: 'platform'`. Refund submission omits Connect
transfer and application-fee reversal flags. Omission or `'legacy-connect'` preserves the
legacy request exactly. The captured configuration cannot be changed by a refund body or
later object mutation. Platform mode rejects a charge-time Connect extension and a Connect
authorizer configuration before any provider call. It never routes beneficiary payouts.

The existing immediate refund result retains its provider-event identity. Modern reviewed
refunds reconcile using their original `refundKey` against `platformRefundKey` metadata and
the exact original amount/currency/PaymentIntent; a lookup never resubmits the refund.
