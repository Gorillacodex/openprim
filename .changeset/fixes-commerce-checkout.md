---
"@openprim/commerce-checkout": minor
---

- `onSettle` runs once per order, however often the settlement arrives.
- A settlement that arrives after a refund, full or partial, delivers nothing. Call `fulfillOrder` yourself for the rest of a partly refunded order.
- A payment is accepted when the provider reports its time in whole seconds.
- The webhook store for tests uses a `claim_token` column.
