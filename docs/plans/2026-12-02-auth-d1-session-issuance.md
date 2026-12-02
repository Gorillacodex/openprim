# D1 session issuance repair

1. Run the guarded sign-in path against native Miniflare D1 auth tables. Verify the current PostgreSQL-only statement fails there.
2. Add the D1 storage branch while preserving the login guard and its PostgreSQL statement. Prove native session persistence, JWT verification, and refusal when a version, role, password, or status change precedes issuance.
3. Run the existing PostgreSQL sign-in and session-race coverage, auth `secaudit-*` suites, typecheck, and package build. Review the exact storage diff, add a changeset, and qualify the new archive in PrimCMS before repeating the four-viewport browser run.
