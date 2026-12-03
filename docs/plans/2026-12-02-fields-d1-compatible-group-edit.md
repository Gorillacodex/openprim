# Native D1 compatible field-group change verification

1. Share preview normalization, impact token, callback apply checks, immutable version and receipt SQL. Add a scoped D1 read planner and exact native evidence guards.
2. Qualify D1 and PostgreSQL preview/apply equivalence using real database fixtures. Verify successful title edit with existing node, revision, current document and reusable document data preserved. Test unrelated writes, relevant data drift, compatible and incompatible patches, code ownership, revocation, duplicate operation or optimistic claims, exact replay receipt drift, and late rollback.
3. Check the public exports, Fields typecheck, and distributable package build.
4. Exercise native retention across an incompatible field removal, deactivation with live references, exact replay and unchanged stored data. Compare the result to the callback path on the same legacy-shaped fixture.
