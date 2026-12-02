# Options Page backup projection verification

1. Add the authorized, read-only backup projection and reuse its native view for values and revisions. Keep the transfer exporter’s interchange format intact.
2. Exercise real PostgreSQL and Miniflare D1 with values, revisions, autosaves and staged data. Verify exact metadata, denied scope, malformed data and redaction failure. Run the existing transfer exports and the Fields typecheck and build.
3. Compose the payload with the exact deactivation impact, authority and captured snapshot in PrimCMS. Verify the stored manifest and immutable payload in the destructive batch before any purge. Prove rollback after a late failure and restore compatibility on both databases.
