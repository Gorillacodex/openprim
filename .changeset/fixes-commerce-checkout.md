---
"@openprim/commerce-checkout": minor
---

- `onSettle` runs once per order, however often the settlement arrives.
- A settlement that arrives after a refund, or while one is pending, delivers only the lines that were not refunded in full.
- A payment is accepted when the provider reports its time in whole seconds.
- The webhook store for tests uses a `claim_token` column.
