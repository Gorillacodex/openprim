# Google model list verification

1. With a stubbed fetch, check the URL, the `x-goog-api-key` header with no `key` query parameter, `GET`, `redirect: 'error'`, `pageSize` and the `pageToken` of the next request. Check filtering by `generateContent`, the `models/` prefix strip, unsafe and tuned names skipped, the label rule and first-wins deduplication.
2. Answer 20 pages that each name a next page: `listModels()` rejects with `ModelListTruncatedError` after exactly 20 requests, and `isModelListTruncatedError` accepts it. Answer 19 pages with a next page and a 20th without one: the 20 pages' models return as success. Repeat the cap with an injected `models.list`.
3. Answer 401, 403, 429 with and without `RESOURCE_EXHAUSTED`, 503, 400 and 404, a network rejection, a non-object page and a non-array `models`. Check each typed error from the table in the boundary spec and that no provider text reaches the message. Check that a malformed key fails before any request and that an injected client without `models.list` is `unsupported_capability`.
4. Run the `@openprim/ai` tests, typecheck and packed-consumer check.
