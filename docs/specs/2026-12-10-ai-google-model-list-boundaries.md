# Google model list

`makeGoogleAdapter(creds).listModels()` returns the models the key may use for text generation, or rejects with a typed error. It never returns a partial catalog as success, so a host can cache a successful answer as the complete list.

## Endpoint

The default transport reads `GET https://generativelanguage.googleapis.com/v1beta/models` through `@openprim/util/outbound-fetch` (native fetch with `redirect: 'manual'`: Cloudflare Workers refuse `redirect: 'error'` with a TypeError before any request), the key in the `x-goog-api-key` header (never in the query), any redirect answer refused without following it, `pageSize=1000`, and `pageToken` set to the previous page's `nextPageToken`. Each page body is bounded at 16 MiB, as for generation. The key must be 1 to 8192 printable ASCII characters; any other key rejects with `AuthError` before any request. An injected `createClient` client may provide `models.list({ pageSize, pageToken })` returning one page with the same shape; an injected client without `models.list` rejects with `GenerationControlError('unsupported_capability')`.

## Paging and the cap

Pages are read in order until a page has no `nextPageToken`: the field is absent or the empty string. A `nextPageToken` that is present but not a string (a number, `null`, a Boolean, an object or an array) is a malformed page and rejects with `GenerationResponseError`; it never ends the list. At most 20 pages are read. When the 20th page still names a next page, `listModels()` rejects with `ModelListTruncatedError` (`code: 'model_list_truncated'`, `retryable: false`, `pagesRead: 20`, `provider: 'google'`), exported from `@openprim/ai` with the structural guard `isModelListTruncatedError`. The models already read are discarded. The host keeps its previous list and may try again later.

## Result

An entry is kept when its `name` is `models/<id>` with `<id>` matching `[A-Za-z0-9][A-Za-z0-9._-]{0,199}` and its `supportedGenerationMethods` array includes `generateContent`. Other entries, including tuned models, non-objects and unsafe names, are skipped. Each kept model is `{ id, label, capabilities: { generate: true } }`: the id without the `models/` prefix, and the trimmed `displayName` as label when it is a nonblank string of at most 200 characters, otherwise the id. The first entry for an id wins; order follows the pages.

## Errors

Every rejection is typed and carries the fixed message `Google generation request failed` (or the typed error's own fixed message), never provider text or the key.

| Condition | Error |
| --- | --- |
| HTTP 401 or 403, or HTTP 400 whose error names an invalid key (a detail with reason `API_KEY_INVALID`, or the message "API key not valid") | `AuthError` |
| A redirect answer (any 3xx, or an opaque redirect); its Location is never requested | `FatalError` |
| HTTP 429 whose error status is `RESOURCE_EXHAUSTED` or whose message names a quota | `QuotaExhaustedError` |
| Any other HTTP 429 | `RateLimitError` |
| HTTP 5xx, or a network failure (including a request the runtime refuses to send) | `TransientError` |
| Any other non-success status, such as 400 or 404 | `FatalError` |
| A page that is not a JSON object, has a non-array `models`, has a present non-string `nextPageToken`, or exceeds the body bound | `GenerationResponseError` |
| The page cap reached with a next page named | `ModelListTruncatedError` |
| An injected client without `models.list` | `GenerationControlError('unsupported_capability')` |

Errors thrown by an injected client are mapped the same way: `AuthError`, `QuotaExhaustedError`, `RateLimitError` and `TransientError` keep their type with the fixed message; other errors map by their `status` and network `code` as for generation, and otherwise become `FatalError`.

`listModels()` takes no signal or deadline and does not retry. The host bounds it with its own timeout.
