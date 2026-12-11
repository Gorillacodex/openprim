# Google model list

`makeGoogleAdapter(creds).listModels()` returns the models the key may use for text generation, or rejects with a typed error. It never returns a partial catalog as success, so a host can cache a successful answer as the complete list.

## Endpoint

The default transport reads `GET https://generativelanguage.googleapis.com/v1beta/models` through `@openprim/util/outbound-fetch` (native fetch with `redirect: 'manual'`: Cloudflare Workers refuse `redirect: 'error'` with a TypeError before any request), the key in the `x-goog-api-key` header (never in the query), any redirect answer refused without following it, `pageSize=1000`, and `pageToken` set to the previous page's `nextPageToken`. Each page body is bounded at 16 MiB, as for generation. The key must be 1 to 8192 printable ASCII characters; any other key rejects with `AuthError` before any request. An injected `createClient` client may provide `models.list({ pageSize, pageToken })` returning one page with the same shape; an injected client without `models.list` rejects with `GenerationControlError('unsupported_capability')`.

## Paging and the cap

Pages are read in order until a page has no `nextPageToken`: the field is absent or the empty string. A `nextPageToken` that is present but not a string (a number, `null`, a Boolean, an object or an array) is a malformed page and rejects with `GenerationResponseError`; it never ends the list. At most 20 pages are read. When the 20th page still names a next page, `listModels()` rejects with `ModelListTruncatedError` (`code: 'model_list_truncated'`, `retryable: false`, `pagesRead: 20`, `provider: 'google'`), exported from `@openprim/ai` with the structural guard `isModelListTruncatedError`. The models already read are discarded. The host keeps its previous list and may try again later.

## Result

An entry is kept when its `name` is `models/<id>` with `<id>` matching `[A-Za-z0-9][A-Za-z0-9._-]{0,199}` and its `supportedGenerationMethods` array includes `generateContent`. Other entries, including tuned models, non-objects and unsafe names, are skipped. Each kept model is `{ id, label, capabilities: { generate: true }, output, systemInstruction }`: the id without the `models/` prefix, and the trimmed `displayName` as label when it is a nonblank string of at most 200 characters, otherwise the id. The first entry for an id wins; order follows the pages.

## Output and system instruction

`generateContent` is offered by text models and also by text-to-speech, image, live audio, robotics and computer-use models, and by Gemma, which refuses a system instruction (`Developer instruction is not enabled`). `models.list` has no output-modality field, so the adapter classifies each kept model with `classifyGoogleModel({ id, displayName, description })`, exported from `@openprim/ai/google` so a host can classify a stored id the same way. The classification is **best effort**, from names and descriptions only, using rules, never a list of model names. Each capability is known-yes, known-no or unknown, and a model with no evidence is unknown, never "text that takes a system instruction".

- The id and the display name are read as lower-case words (split on every character that is not a letter or a digit), so `imagine` is not `image` and `latest` is not `live`.
- The description is read up to its first 2000 characters, by the list and by `classifyGoogleModel` alike, so the same metadata gives the same answer on both paths.
- `output: 'audio'` when a word is `tts`, `audio` (`native-audio`), `live`, `speech`, `lyria` or `music`.
- Otherwise `output: 'image'` when a word is `image` (`-image`, `image-generation`) or `imagen`, or the words `nano` `banana` follow each other.
- Otherwise `output: 'other'` when a word is `robotics`, `video`, `veo`, `omni`, `genie`, `embedding`, `transcribe` or `decision`, or the pairs `computer` `use` or `deep` `research` occur.
- Otherwise the description counts for phrases that name a non-text output: "text-to-speech" or "native audio" → audio; "image generation", "image editing", "image preview" or "generates images" → image; "video generation" → other. A description that says what a model accepts ("understands text, images and audio") changes nothing.
- Otherwise `output: 'text'` when a word is `gemini`, `gemma` or `learnlm` (families whose models output text), or the description names text output ("text generation", "generates text", "large language model").
- Otherwise `output: 'unknown'`.
- Text output is known-yes for `'text'`, known-no for `'image'`, `'audio'` and `'other'`, unknown for `'unknown'`.
- `systemInstruction` (`ModelCapability`: `'yes' | 'no' | 'unknown'`): `'no'` when a word is `gemma`; `'yes'` for a text model with the word `gemini` or `learnlm`; `'unknown'` for everything else, including non-text models and text known only from a description.

## Filters

`listModels(options?: ListModelsOptions)`: `{ output?: ModelOutput; systemInstruction?: ModelCapability }`. Each field given keeps only the models whose field equals it, applied after every page is read and deduplicated. The strict match `listModels({ output: 'text', systemInstruction: 'yes' })` returns only models known to output text and known to take a system instruction; a model unknown on either count is excluded. With no options, or `{}`, the list is every kept model, as before. The page cap and the errors are the same with or without options. `ModelOption.output` and `ModelOption.systemInstruction` are optional in the shared type; other adapters may leave them out, and a host doing a strict match treats an absent field as unknown.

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
