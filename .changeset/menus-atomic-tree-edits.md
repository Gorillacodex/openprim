---
"@openprim/menus": patch
---

`moveMenuItem`, `reorderMenuItems` and `removeMenuItem` now run their reads, validation and every position update in one transaction that holds a per-menu advisory lock, when the handle supports transactions. A failure partway through no longer leaves sibling positions half-renumbered, and concurrent edits of the same menu are serialized instead of interleaving. Handles without interactive transactions (neon-http) behave as before.
