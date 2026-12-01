---
"@openprim/audit": patch
"@openprim/auth": patch
"@openprim/content": patch
"@openprim/db": patch
"@openprim/forms": patch
"@openprim/jobs": patch
"@openprim/mail": patch
"@openprim/notifications": patch
"@openprim/record-store": patch
"@openprim/search": patch
"@openprim/util": patch
---

Every export of these packages now also has a `"default"` condition pointing at the same ESM file as `"import"`. CommonJS-based loaders, such as the one drizzle-kit uses to read schema files, can now resolve them (with only `"import"` they failed with `ERR_PACKAGE_PATH_NOT_EXPORTED`). ESM consumers are unaffected.
