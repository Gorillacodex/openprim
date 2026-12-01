---
"@openprim/commerce-reviews": patch
---

`pushReviewsSchema` no longer drops an existing `review` table. If the current schema already has a `review` table without `purchase_id` (for example an unrelated table of the host's), it now throws `ReviewsMigrateError` with detail `'incompatible-existing-table'` and leaves the table, its rows and anything that depends on it untouched. Previously it ran `DROP TABLE review CASCADE`. A `review` table in another schema is ignored.
