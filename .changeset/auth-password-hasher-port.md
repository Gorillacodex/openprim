---
"@openprim/auth": minor
---

`createCustomEngine` accepts an optional `passwordHasher` (`{ hash, verify }`, where `verify` returns `{ ok, rehashNeeded }`), the same shape as a host's own password-hashing port. When it is set, sign-up, sign-in, password change and rehash-on-login all go through it and the built-in PBKDF2 + pepper scheme is not used: `pepper` becomes optional, a stored hash is replaced only when `verify` returns `rehashNeeded: true`, and the unknown- or disabled-email branch of `signIn` verifies against a dummy the engine makes once with `passwordHasher.hash` of a random value, so it costs one real verify in the port's own format and still rejects with `bad_credentials`. Without `passwordHasher`, behaviour is unchanged and a missing pepper secret still throws `InvalidEngineConfigError`.
