# Utility leaves

Import the named capability you need; the package export map and declaration files describe
its independent typed leaves. Host/provider/framework adapters remain in their owning modules.

## Rooted same-origin navigation

`@openprim/util/relative-url` exports `normalizeRelativeUrl(value)` and structural
`isRelativeUrlError`. It normalizes a rooted path, query and fragment without adopting a
caller host. Absolute or scheme-relative URLs, unsafe decoded separators, malformed encoding,
controls and unpaired Unicode surrogates are rejected with `INVALID_RELATIVE_URL`, never
input text. Input is bounded to2048 code units. Route authorization and query meaning remain
the consuming application's responsibility. This leaf does not navigate or call a provider.

## Outbound HTTP on Workers and Node

`@openprim/util/outbound-fetch` exports `outboundFetch(input, init, { fetch, signal, timeoutMs })`,
`readBoundedBytes` / `readBoundedText(response, { maxBytes, signal, timeoutMs })`, `remainingMs`, `OutboundFetchError`, the structural
guard `isOutboundFetchError`, `isRedirectResponse` and `OUTBOUND_MAX_BYTES` (16 MiB). Cloudflare Workers'
fetch refuses `redirect: 'error'` with a TypeError before any request, so every request goes out with
`redirect: 'manual'` and a redirect answer (any 3xx, or an opaque redirect) becomes
`OutboundFetchError('redirect')` with its body cancelled: the Location is never requested, so credentials
never reach it. Transport failures are `network`, `deadline` or `canceled` with fixed messages (the
transport's own error is the non-enumerable `cause`); an injected `fetch` keeps a package's test seam. The
request's `timeoutMs` ends when the response arrives; a body read has its own `timeoutMs` (pass `remainingMs` of the
call's budget). Deadlines take any positive finite number of milliseconds, rounded up, at most `OUTBOUND_MAX_TIMEOUT_MS`
(2^31 - 1 ms; a longer one is a `RangeError`, as Node would clamp it to an instant timeout), and they hold even
against a transport or body source that ignores cancellation. The
leaf is tested under Node and inside workerd (`vitest.cloudflare.config.ts`).

## Message templates

`@openprim/util/template/text` exports `render(template, data)` for plain-text bodies and
subjects. `@openprim/util/template` exports the same renderer along with
`renderHtml(template, data)` and `escapeHtml(text)`. Both renderers read own properties of
`data` and substitute an empty string for missing values.

Use `renderHtml` with trusted HTML markup and `{{key}}` slots in ordinary HTML text, such
as `<p>Hello {{name}}</p>`. It escapes each value and preserves the template's markup.
Slots in tags, attributes, comments, special elements such as `<script>` and `<textarea>`,
template contents, SVG, or MathML
raise `HtmlTemplateContextError` before any substitution, even for a missing value. The
error exposes the code `UNSAFE_HTML_TEMPLATE_CONTEXT` and the slot's source offset.
Entity-encode literal `<` in template text.

`@openprim/mail` and `@openprim/notifications` re-export the renderers, error class, and
`isHtmlTemplateContextError`. `notify` applies the same rule to `template.html` and rejects
an invalid template before sending. For dynamic URLs or rich templates, render the HTML
with a context-aware renderer in the host and pass the rendered markup without slots.
