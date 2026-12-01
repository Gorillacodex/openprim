---
"@openprim/menus": patch
"@openprim/db": minor
---

`addMenuItem`, `moveMenuItem`, `reorderMenuItems`, `removeMenuItem`, and `deleteMenu` share a per-menu advisory lock when given an interactive PostgreSQL handle. They validate and write in one transaction with PostgreSQL's Read Committed isolation. If called inside a transaction, the enclosing transaction controls isolation and holds the lock until it ends. Await successive menu edits within the same enclosing transaction in order. Query-only drivers such as Neon HTTP retain ordered statement-by-statement writes.

`@openprim/db/locking` exports `supportsPostgresTransactions`, which distinguishes interactive PostgreSQL handles from query-only handles, including Neon HTTP's runtime transaction stub.
