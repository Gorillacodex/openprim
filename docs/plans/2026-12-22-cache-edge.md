# Edge cache verification

1. `sharedMaxAge`: the output of `cacheHeaders` for all three CDN profiles; `s-maxage`, and `public` with `max-age`; case, tabs, empty list members and quoted values; repeated headers; each refusing directive, plain and with a field list; zero, missing, signed, decimal, exponent and suffixed numbers, repeated lifetimes, broken quotes and directives hidden inside quotes; several CDN headers.
2. A hit: no render, and the same status, status text, headers and body as the miss, with `Cache-Tag`, `ETag`, the CDN header and a non-ASCII value; it ends exactly at the page's own lifetime (fake clock); changes the host makes to an answer do not reach the store.
3. Version: a new version or deploy renders again; content that changes during a render is not served for the new version; `null`, a throw, a rejection and an empty value touch no cache.
4. Key: 25 different inputs, some made to look alike, give 25 keys; part order and fragment do not matter; the literal URL of a stored key is a page of its own; the key carries no visitor header; a store that returns one entry for every key, or a foreign response, is a miss.
5. Requests: every `bypass` answer but `false`; HEAD, POST, `Range` and `Authorization` reach `render` as the same object, also when the page is cached; a missing `bypass` or `deployId` is a `TypeError`.
6. Storing: each listed status; twelve others; each refusing header; the shape of the stored copy; the internal header in rendered responses and in requests.
7. Failures: every row of the failure table in the boundary spec; an `onFailure` that throws, rejects, never settles or is missing.
8. Body: read by the visitor while it is still being rendered; failing midway with and without `background`; a visitor who cancels.
9. The memory store: lifetime by its clock, bound, replacement, a failing body, invalid options.
10. Inside workerd (`vitest.cloudflare.config.ts`), with the runtime's own `caches`, `Response` and `ExecutionContext`: miss and hit, validators, versions, a named cache, a redirect whose `Location` repeats the query string, a streamed body, a failing body, and the write handed to `waitUntil`. The cache behind the API is the local one of the test runtime, not Cloudflare's network.
11. Break each guarantee in the source once and see a test fail. Run the build, typecheck and tests of `@openprim/util` and `@openprim/cache`, and the new block of `tools/bundle-check.mjs`.
