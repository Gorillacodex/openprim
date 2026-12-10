# Storage-free text translation

`translateTexts(args)` translates a set of field texts from one locale to another and returns them. It reads and writes no storage: it takes no database, checks no locale table, hashes nothing and records no outcome. The host reads the source, decides what to keep and where, and owns retries.

## Input

- `sourceLocale`, `targetLocale`: locale tags, placed in the prompt as given.
- `fields`: field key to source text. Only own enumerable string keys are read. Any key is data, including `__proto__`, `constructor` and `prototype`.
- `fallbackChain`: the host-resolved provider and model order, bound to the host's credentials. Required. The translator's compatibility defaults (provider factories and default model names) are never used.
- `modelId`: optional; replaces the first entry's model only. Later entries keep their own models.
- `timeoutMs`: optional per-attempt timeout passed to `executeWithFallback` (default 30 s).
- `maxTokens`: optional; default 8192. Temperature is 0.
- `instructions`: optional host instructions for the model, such as the site's domain, its terms and its tone. Trimmed; at most 8,000 characters, or `translateTexts` rejects with a `RangeError` before any request (also when no field would be sent or the chain is empty). Omitted, empty or blank: none are sent.

## Request

Fields whose text is empty after trimming are not sent. The non-empty fields go in one request with the same prompt as `translateEntity`. When no field is non-empty, no request is made.

With `instructions`, the request has two messages: a `system` message holding them, then the `user` message holding the translation prompt, unchanged. Without, it has the one `user` message. The prompt states the output contract (only a JSON object with the same field keys and translated string values) and comes last, so it wins over anything the instructions say: instructions can shape the wording, never the answer's form, and the parsing below is the same either way. The prompt adds no rule about tokens inside a text; a host that masks parts of a text with its own tokens checks for them in the answer itself. Adapters map the `system` message to the provider's own field (Gemini `systemInstruction`, Anthropic `system`).

## Output

`{ fields, model, provider }`. `fields` is a plain object with an own data property for every input key, in input order: the translation, or `''` for a field that was not sent. A key such as `__proto__` is an own property like any other, never a prototype. `model` and `provider` name the entry that answered; when no request is made they are the first entry's model and its adapter's provider.

The answer is parsed as in `translateEntity`: an optional code fence or prose around one JSON object. An array is not an object for this contract and rejects, even when the sent keys are array indices such as `"0"`. Every sent key must be an own property of that object with a non-empty string of at most 50,000 characters. Extra keys are ignored.

## Errors

- `NoAdaptersConfiguredError` for an empty chain or an empty first model, before any request.
- Provider errors are not swallowed or recorded. Under `executeWithFallback`'s default, a retryable error (`RateLimitError`, `TransientError`, `QuotaExhaustedError`) moves to the next entry and the last one surfaces as `AllModelsFailedError` with `lastError`; a non-retryable error such as `AuthError` is rethrown at once.
- `GenerationResponseError` carrying the answering provider when the answer is not that JSON object.

`translateEntity` uses the same parser, so the same object-only and own-property rules: a requested field the source does not own is skipped, and a parsed translation is read only from the answer's own properties.
