---
"@openprim/auth": minor
---

Security fixes for logins, sessions and tokens.

- **Custom engine:** a refresh token that was replaced is recognised after any number of rotations, and its use ends every session of the user. Disabled users cannot refresh. `signOut(sessionId, refreshToken)` also ends the session the refresh token belongs to. Keep an old JWT secret in `jwtSecrets` for 30 days when you rotate it.
- Run `userSessionsIndexesSql()` on an existing PostgreSQL database, one statement at a time.
- **Better Auth:** resetting or changing a password ends every session and, with the OIDC provider, every token of connected clients. `signOut` ends the access tokens of that session. `signIn` returns a `refreshToken` that `refresh` accepts.
- `secret` and `baseURL` are required, and so is `provider.clientPrivileges` with the OIDC provider. If you relied on the default URL, moving to https renames the session cookie, so users sign in again.
- Deleting an OIDC client or a user deletes its tokens and consents. Run `betterAuthOidcMigrations` again, or generate a migration if you use the Drizzle schema.
- **OIDC client:** `startAuthorization` also returns `browserBinding`. Store it in an HttpOnly, Secure, SameSite=Lax cookie named `browserBindingCookie(authorizationUrl)` and pass the cookie to `finishAuthorization(callbackUrl, cookie)`; the README shows both steps. The native client is unchanged.
- **Codes by email:** `OtpStore` has `chargeAttempt` and `consume` instead of `delete`; the README has the SQL. Addresses are trimmed and lowercased.
- **API keys:** new `revokeApiKey`, `revokeApiKeysForOwner` and the `isOwnerActive` option of `verifyApiKey`.
- **OAuth provider:** redirect addresses must use https, http on this machine, or an app scheme such as `com.example.app:/callback`.
