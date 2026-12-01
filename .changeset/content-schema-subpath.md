---
"@openprim/content": minor
---

Add the `@openprim/content/schema` subpath, which exports `contentSchema`, its tables and the `ContentSchema` type on their own, so hosts (and drizzle-kit configs) can import the schema without loading the whole package barrel. The barrel still exports them.
