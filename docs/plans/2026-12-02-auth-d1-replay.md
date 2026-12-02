# Native D1 refresh replay qualification

1. Exercise live rotation, grace, and per-device sign-out on native D1. Reproduce the unsupported callback on a replay past grace.
2. Prepare the D1-only replay transaction as a guarded ordered batch. Preserve the PostgreSQL callback and the shared refresh policy. Prove revocation includes sessions committed since the read, skips an ended replay session, and rolls back on a failed revocation.
3. Run the native D1 cases, PostgreSQL race and refresh tests, auth security conformance, typecheck, package build, and exact source review. Record this as a separate package candidate from the sign-in migration fix.
