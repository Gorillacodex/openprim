---
'@openprim/content': patch
---

Add `scheduledPromotionStatement(now, dialect, eligible)` for hosts that need to validate additional publication policy before due entries go live. It returns an update that callers can execute in a PostgreSQL transaction or include in a native D1 batch. The trusted host predicate is applied in the same statement as the scheduled status and due-time checks, and is required at runtime: a missing or non-SQL predicate, or a dialect other than `postgres` or `sqlite`, throws `ContentValidationError` before any statement is built. Promotion preserves the scheduled publication date and returns the changed entry IDs, slugs, and types. The existing `promoteScheduled` operation retains its current contract.
