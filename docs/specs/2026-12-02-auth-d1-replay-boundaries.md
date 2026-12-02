# Native D1 refresh replay revocation

Keep the audited refresh token hash, lookup, rotation, grace, replay classification, and token-minting bodies. Keep the full PostgreSQL replay callback and account/session locks byte-for-byte. D1's native batch replaces only that storage callback after the shared logic has classified an active session replay. Normal sign-out, live rotation, and grace refresh retain their existing storage operations.

The replay batch first conditionally advances the observed account's session version only if the same observed session still belongs to that account and remains active. It then revokes all of that account's sessions only if the conditional update succeeded. Both statements run in one native D1 binding batch. The committed version is returned only after both operations succeed. A session that ended while the replay was being handled is an invalid refresh with no version bump. A later session committed before the batch starts is included in revocation. A failure in either statement rolls back every effect. Retain the existing audit behavior when the observed replay session rotated again before the batch.

D1 may continue using the existing signed-session bridge. This scope adds no token or password format, public storage error, or callback capability. D1 password reset and activation still require separately qualified atomic storage support.
