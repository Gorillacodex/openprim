# Verified email ownership verification

1. Implement bounded link issuance and verification using the configured mail adapter. Capture the actual generated message in tests. Verify proof redaction, replacement, expiry and scope isolation.
2. Add lease, commit, and replay predicates and the owner contribution. Reuse the canonical password hash and custom-auth schema. Check affected rows for both writes.
3. In native D1 and PostgreSQL, verify from the delivered message. Prove sign-in compatibility, rollback and retry, and fail-closed behavior on role/version drift and an intervening D1 proof change.
4. Run existing Auth conformance, typecheck and build. Qualify PrimCMS production mail delivery separately.
