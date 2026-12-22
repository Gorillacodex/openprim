---
"@openprim/commerce-orders": minor
---

Refund and access fixes. Run `pushSchema` before you deploy: `refund_intent` has the new nullable columns `lines`, `operation_id` and `result_key`.

- A vendor can refund what was paid for their own lines, with their share of tax and discount. The vendor of a whole order can refund all of it.
- `executeRefund` accepts `operationId`. Pass one per refund, and repeating the call returns the first result. Without it, a repeat of the same lines continues the pending refund.
- A refund with an unknown outcome is not sent again after 23 hours. Pass your payment provider as `lookup` to `executeRefund` and `reconcileStuckRefunds` to settle it by reading it at the provider. `resolvePendingRefund` lets an administrator end one that the provider does not know.
- A refund the provider refused for good no longer counts against the order. `reconcileStuckRefunds` returns `next`; pass it as `after` to continue.
- `getOrderById` and `listOrders` show a vendor their own lines, splits, delivery steps and amounts.
- `markPaid` returns whether this call made the order paid.
- `refundedLineIds` names the lines whose refund has started or is done.
