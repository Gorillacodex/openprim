---
"@openprim/ai": minor
"@openprim/i18n-translator": minor
---

Typed AI errors say why a call failed. `AIError` gains an optional `failure: ProviderFailure` (`reason`: `key_invalid`, `permission_denied`, `billing`, `quota`, `rate_limit`, `model_not_found`, `blocked`, `empty`, `truncated`, `invalid_json`, `invalid_response`, `timeout`, `network`, `unavailable`, `bad_request` or `unknown`; and when known the HTTP status, the provider's status word, its machine reason and its own message, redacted by the new `redactProviderMessage`, never the key). The Google adapter sets it on every error, from Google's error answer: a 402 "prepayment credits are depleted" is `billing`, a 403 `SERVICE_DISABLED` or restricted key is `permission_denied`, a 404 is `model_not_found`, and so on. Error classes, messages and retryability are unchanged. The Google text call `call` now rejects a reply with no text that the safety filters blocked with `GenerationResponseError` (`blocked`) instead of returning empty content. `withTimeout` marks its `TransientError` `timeout`. `translateTexts` says why an answer could not be used: `blocked`, `empty`, `truncated` or `invalid_json`.
