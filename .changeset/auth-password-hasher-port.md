---
"@openprim/auth": minor
---

`createCustomEngine` accepts an optional `passwordHasher` with `hash` and `verify` methods. The engine initializes its verification sentinel before looking up an account on the first sign-in. Supply the existing `pepper` binding alongside the port to verify and upgrade built-in hashes on successful sign-in. Both verifiers run on every attempt during that migration. The Auth README explains how to finish the migration and remove the old pepper binding.
