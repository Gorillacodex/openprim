---
"@openprim/auth": minor
---

Make custom-engine sign-in check account state while issuing the session. A confirmed refresh-token replay now revokes all sessions for the account and advances its session version atomically. Direct callers of `rotateRefreshToken` must pass a transactional PostgreSQL adapter or an existing transaction at `READ COMMITTED`.
