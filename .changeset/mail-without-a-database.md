---
"@openprim/mail": patch
---

Installing `@openprim/mail` no longer installs `@openprim/record-store`, `@openprim/db` and `drizzle-orm`. `@openprim/mail/capture` and `@openprim/mail/testing` work as before. If your own code imports `@openprim/record-store`, run `npm install @openprim/record-store`.
