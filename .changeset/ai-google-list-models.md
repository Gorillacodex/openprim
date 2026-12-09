---
"@openprim/ai": minor
"@openprim/i18n-translator": minor
---

The Google adapter implements `listModels()`: it reads every page of `models.list` (bounded to 20 pages) with the key in the `x-goog-api-key` header and returns the models that support `generateContent`, by id without the `models/` prefix, labelled with their display name and `capabilities.generate: true`. Failures are typed as for generation (`AuthError`, `QuotaExhaustedError`, `RateLimitError`, `TransientError`, `GenerationResponseError` for a malformed page). An injected `createClient` client may provide `models.list`; without it `listModels()` rejects with `GenerationControlError('unsupported_capability')`.

`@openprim/i18n-translator` adds `translateTexts`: the same prompt and parsing as `translateEntity`, with no storage. The host passes the source texts and its own `fallbackChain` (required; the compatibility default models are never used) and gets every key back; provider errors are rethrown rather than recorded, and an answer that is not the fields' JSON rejects with `GenerationResponseError`.
