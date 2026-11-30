# Platform authentication

Use the core contracts and the explicit adapter subpaths described by the package export
map. Applications authorize administrator operations; native engines own credential and
session state. Do not store or compare credentials in presentation code.

## Re-enable an existing user

The custom engine implements `UserAdminEngine.enableUser(userId)`. A disabled identity is
reactivated in one transaction only after its existing sessions and service tokens are
revoked and its native session version advances. Email, roles and password hash stay the
same. The user must sign in again using its existing password; old credentials never revive.
Calling it on an already-active identity is a no-op and does not revoke a fresh session.

The host must verify the actual administrator and permitted target before calling the
engine, and may supply its authentic caller-owned transaction for atomic application audit.
A caller transaction rollback includes the user transition. A retained expired transaction
capability still fails as the native database capability error. Other activation failures use
`UserActivationError` and `isUserActivationError` from core or the custom-engine entrypoint;
messages contain only the typed code, never a user identifier or backend diagnostic.


## Better Auth automatic session JWT headers

`BetterAuthEngineConfig.disableSettingJwtHeader?: boolean` defaults to `false`.
Set it to `true` for a cookie-only runtime that does not need automatic `set-auth-jwt`
headers on `/get-session`. The JWT plugin remains enabled with a 30-day expiry;
authenticated `/token` and public `/jwks` retain their existing behavior. This setting is
available through both `createBetterAuthRuntime` and `createBetterAuthEngine`.

The engine's cookie login, session verification, refresh and session-row revocation
do not consume that automatic header. Suppression can isolate these cookie flows
from an incompatible retained encrypted signing key, but does not repair that key:
explicit token issuance still fails closed. No key rotation, encryption change,
password reset or authentication fallback occurs. Diagnose live key/secret
compatibility separately before adopting this option; synthetic reproduction is
not proof of a live deployment's cause.
