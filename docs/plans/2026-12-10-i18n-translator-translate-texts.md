# Storage-free text translation verification

1. With a fixture adapter, check that empty fields are not sent and come back as `''`, that a request with only empty fields makes no call, that `modelId`, `timeoutMs` and `maxTokens` reach the request, and that an empty chain rejects with `NoAdaptersConfiguredError`.
2. Translate fields named `__proto__`, `constructor`, `prototype`, `toString` and `hasOwnProperty`. Check each translation is an own property of a plain object, in input order. Repeat with those keys empty, with and without another field sent, and check the own `''` placeholders. Answer without such a key and check `GenerationResponseError`.
3. Check that `AuthError` is rethrown, a rate limit surfaces as `AllModelsFailedError` with that `lastError`, and a non-JSON or incomplete answer is `GenerationResponseError`, as is an array answer (fenced or bare) for fields keyed `"0"` and `"1"`.
4. For `translateEntity` on PostgreSQL, store translations of `constructor` and `prototype` fields, and check that a requested `constructor` or `toString` field the source does not own is skipped with no row. Run the `@openprim/i18n-translator` tests and typecheck.
