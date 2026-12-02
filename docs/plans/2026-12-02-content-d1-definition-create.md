# Native D1 content definition creation verification

1. Share create validation, code ownership checks, request and definition hashes, result and event construction, and write SQL with the existing callback APIs.
2. Add one D1 preparation seam per definition kind with commit-time authorization evidence, registry and receipt guards, and canonical prepared audit and outbox.
3. Qualify both exports against Miniflare D1 and the existing PostgreSQL callback suite. Cover exact and changed replay, foreign scope, code-owned and historical keys, stale receipt, authority revocation, concurrent claims, and late-effect rollback. Check the Content typecheck and package build.
