# Provider failure reasons

A typed error from an AI adapter says what kind of failure happened (its class: `AuthError`, `QuotaExhaustedError`, `RateLimitError`, `TransientError`, `FatalError`, `GenerationResponseError`), but not why in terms a host can turn into words for a person. A Google key that lists models while every `generateContent` answers HTTP 402 "Your prepayment credits are depleted" came out as a bare `FatalError`, the same as a retired model (404) or a refused argument (400); an API that is not enabled for the key's project was the same `AuthError` as an unknown key; a reply the safety filters blocked, an empty reply and a reply that is not the JSON asked for were all one `GenerationResponseError`. A host could only say "the provider failed".

## The failure

`AIError` gains an optional `failure: ProviderFailure`, set by the adapter when it can tell; the classes, their `.message` (no provider text), `retryable`, `code` and the guards are unchanged:

```ts
type ProviderFailureReason =
  | 'key_invalid' | 'permission_denied' | 'billing' | 'quota' | 'rate_limit' | 'model_not_found'
  | 'blocked' | 'empty' | 'truncated' | 'invalid_json' | 'invalid_response'
  | 'timeout' | 'network' | 'unavailable' | 'bad_request' | 'unknown'
type ProviderFailure = { reason; httpStatus?: number; status?: string; detailReason?: string; providerMessage?: string }
```

`status` is the provider's status word (Google's `error.status`, such as `RESOURCE_EXHAUSTED`, or a finish or block reason such as `SAFETY`), `detailReason` its machine reason (Google's first `ErrorInfo` `reason`, such as `API_KEY_INVALID` or `SERVICE_DISABLED`), `providerMessage` its own message passed through `redactProviderMessage`. A field is absent when not known. `RateLimitError`, `TransientError`, `QuotaExhaustedError`, `AuthError` and `FatalError` take it as a fourth constructor argument, `GenerationResponseError` as its second.

## redactProviderMessage(message, apiKey?)

One line (whitespace collapsed), at most `MAX_PROVIDER_MESSAGE_CHARS` (300) characters, with: the key given removed; every Google-key-shaped token (`AIza` and 8 or more key characters) replaced by `[redacted]`; the value of `key=`, `api_key=`, `apikey=`, `token=`, `access_token=` and `secret=` replaced; and every token of 20 or more `[A-Za-z0-9_-]` characters that mixes lower case, upper case and digits replaced. Plain words stay, however long (`generate_content_free_tier_requests`). The Google adapter applies it to every message it carries, with the call's key, and again when it re-throws an injected client's error.

## Google: the reason of an error answer

From the HTTP status, `error.status`, the `ErrorInfo` reasons in `error.details` and `error.message`, the first rule that matches:

1. 401 → `key_invalid`.
2. 400 with reason `API_KEY_INVALID` or the message "API key not valid" → `key_invalid`.
3. 403 whose message says the key was reported as leaked → `key_invalid`.
4. Reason `SERVICE_DISABLED`, `API_KEY_…BLOCKED` (service, HTTP referrer, IP address, Android or iOS app), `CONSUMER_INVALID` or `ACCESS_TOKEN_SCOPE_INSUFFICIENT` → `permission_denied` (the API is not enabled for the key's project, or the key is restricted).
5. 402, or 400, 403 or 429 whose message says the prepaid credits are used up (prepay, prepaid, credits depleted, exhausted or used up) → `billing` ("Your prepayment credits are depleted"); a 400 or 403 whose message says billing is off (enable billing, billing not enabled or disabled, billing account) → `billing`. Never the bare word "billing": Google's quota answer (429) says "please check your plan and billing details", which is a quota.
6. Other 403 → `permission_denied`.
7. 429 with status `RESOURCE_EXHAUSTED` or a message naming it or a quota → `quota`; other 429 → `rate_limit`.
8. 404 → `model_not_found`.
9. 5xx → `unavailable`; other 4xx → `bad_request`; no status → `unknown`.

The class still follows the HTTP status as before: 401, 403 and an invalid-key 400 are `AuthError`; 429 is `QuotaExhaustedError` for `quota` and `billing`, else `RateLimitError`; 5xx is `TransientError`; everything else `FatalError`. An error answer whose body is not JSON keeps its HTTP status. A transport failure is a `TransientError` with `network`; a redirect answer a `FatalError` with `unknown`. A successful answer that is not a JSON object, or a malformed response field, is a `GenerationResponseError` with `invalid_response`; a JSON-mode answer that is not JSON, `invalid_json`. An injected client's error is read the same way: its `status`, and its message, parsed as Google's error answer when it is one.

## Google: a blocked reply

`callWithMetadata` answers as before, with the block in its metadata, except that a prompt safety rating marked blocked (already a `GenerationResponseError`) now carries `blocked`. The text call `call`, which has no metadata to say so, rejects a reply with no text whose prompt was blocked (`promptFeedback.blockReason`), whose candidate is marked blocked, or whose finish reason is `SAFETY`, `PROHIBITED_CONTENT`, `BLOCKLIST`, `SPII`, `RECITATION` or `IMAGE_SAFETY`, with `GenerationResponseError` and `{ reason: 'blocked', status: <the block or finish reason> }`. A reply with no text and no block is returned as before.

## withTimeout

A deadline passed rejects with `TransientError` and `{ reason: 'timeout' }`.

## i18n-translator: translateTexts

When the answer can't be read as the fields' JSON, the `GenerationResponseError` says why: no text → `blocked` when its finish reason (any provider's, upper-cased: `SAFETY`, `PROHIBITED_CONTENT`, `BLOCKLIST`, `SPII`, `RECITATION`, `IMAGE_SAFETY`, `CONTENT_FILTER`, `REFUSAL`) says so, else `empty`; a finish reason `MAX_TOKENS` or `LENGTH` → `truncated`; otherwise `invalid_json`. The finish reason is the failure's `status` for `blocked` and `truncated`.

## Never

The key in a failure; the request or the prompt in a failure; provider text in `.message`.
