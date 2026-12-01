# @openprim/mail

## 0.1.0

- Initial npm release under the `@openprim` scope.

## Before the npm release

### 0.2.1

#### Patch Changes

- 9e9142d: Keep original Resend message payload and idempotency semantics over bounded fixed-origin HTTP without exposing provider diagnostics or adopting ambient configuration.

### 0.2.0

#### Minor Changes

- a437c52: Add application integration support for Better Auth GitHub/runtime/password-reset/email-verification host wiring, a Worker-safe SendGrid mail adapter, host-supplied translation fallback chains with successful-model provenance, recipient-specific RFC 8058 unsubscribe URLs, and a republish of the current uploads package surface including the R2 storage adapter.

### 0.1.1

#### Patch Changes

- 801cad3: Preserve adopter compatibility while validating the modernization against newer peer majors: Google GenAI 1/2, Cloudflare Workers types 4/5, ioredis 5/6, Postmark 4/5, and web-vitals 4-6. The implementation remains compatible with both the previous supported peer line and the newly tested line instead of forcing an unnecessary breaking peer floor.

### 0.1.0

#### Minor Changes

- 0170476: add `mail/capture` (`makeCaptureAdapter({ store: RecordStore<CapturedMail> })` — records sends verbatim to a pluggable store; D1 never enters mail) + `mail/testing` (`makeFakeMailAdapter` = capture over an in-memory record-store; assert via `.store.list()`). `record-store` is an OPTIONAL peer (`peerDependenciesMeta.optional`) — a resend-only adopter never installs it

### 0.0.1

#### Patch Changes

- d72b1ba: Initial publish — first versioned release.
