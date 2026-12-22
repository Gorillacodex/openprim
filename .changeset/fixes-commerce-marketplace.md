---
"@openprim/commerce-marketplace": patch
---

- Older payout details that arrive late do not replace newer ones.
- Approving and suspending a seller at the same moment cannot overwrite each other.
- `getVendorOrders` shows a vendor their own part of each order.
