---
"@openprim/content": minor
---

Protected and members-only entries stay private in lists, older read functions, search and exports.

- Protected entries have an empty `body` in lists. Load an entry before you edit it, and do not save the listed body.
- Members-only entries need a member, a system actor or edit rights.
- Search and the older read functions use the `content_password_credentials` table.
- Search snippets are escaped HTML.
