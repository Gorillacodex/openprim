---
"@openprim/billing": minor
---

Payment fixes. Update your webhook store and check your PayPal refunds.

- `DedupStore.claim(eventId, claimToken)` returns `won`, `processed` or `in_flight`. An event in flight is answered with 503, so the provider delivers it again. Add a nullable `claim_token` column and `releaseClaim(eventId, claimToken)`; the SQL is in the type's documentation.
- PayPal `reconcileRefund` only looks a refund up. It finds refunds sent by this version or later; look earlier ones up at PayPal. For subscription payments, `refundSale` replaces `reconcileSaleRefund`.
- A refund with a status this version does not know stays pending. `reconcileRefund` accepts `chargeKey` and then returns the same `refundKey` as `refund`.
- PayPal `refund` confirms a completed refund when the answer has no amount, and the default client works on Cloudflare Workers.
- Amounts in currencies without decimals, such as JPY, are whole units at PayPal. HUF and TWD amounts must be whole, too. Morning accepts only currencies with two decimals.
- Stripe webhooks are verified on Cloudflare Workers. If you inject a Stripe client, it needs `webhooks.constructEventAsync`. Refund ids that start with `pyr_` are recognised.
- Payout providers can have `checkPayout`, which runs before a payout is claimed.
