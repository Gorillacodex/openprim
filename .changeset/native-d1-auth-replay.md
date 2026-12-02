---
"@openprim/auth": patch
---

Revoke account sessions atomically on D1 after a refresh token replay while preserving the PostgreSQL transaction and shared refresh policy.
