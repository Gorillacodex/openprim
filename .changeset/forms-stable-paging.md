---
"@openprim/forms": minor
---

`createDbSubmissionStore().list` pages by `(createdAt, id)` instead of `createdAt` alone, so submissions that share a millisecond across a page boundary are no longer skipped. `nextCursor` is now an opaque string; pass it back unchanged. Cursors issued by earlier versions (a bare `createdAt` ISO string) are still accepted, and a malformed cursor rejects with `RangeError`. `formsTableSql` creates the index `form_submissions_form_created_id_idx` on `(form_id, created_at DESC, id DESC)` that this query uses; existing databases should create it too (the old `form_submissions_form_created_idx` is then redundant and can be dropped).
