---
"@openprim/commerce-inventory": patch
"@openprim/commerce-orders": patch
---

Drizzle Kit makes the same indexes as `pushSchema` now. Four were missing from the tables: `uq_active_holder` and `ix_active_sku` on `stock_reservation`, `ix_order_line_order` on `order_line` and `ix_refund_intent_order` on `refund_intent`. If you use `pushSchema`, nothing changes.

If you use Drizzle Kit, run `drizzle-kit generate` and `drizzle-kit migrate` after the update. `uq_active_holder` is unique. If one holder has two open holds for one item, the migration stops and changes nothing. The README of commerce-inventory shows how to find and release them.
