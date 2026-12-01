# Platform utility leaves

Import the named capability you need; the package export map and declaration files describe
its independent typed leaves. Host/provider/framework adapters remain in their owning modules.

## Rooted same-origin navigation

`@openprim/util/relative-url` exports `normalizeRelativeUrl(value)` and structural
`isRelativeUrlError`. It normalizes a rooted path, query and fragment without adopting a
caller host. Absolute or scheme-relative URLs, unsafe decoded separators, malformed encoding,
controls and unpaired Unicode surrogates are rejected with `INVALID_RELATIVE_URL`, never
input text. Input is bounded to2048 code units. Route authorization and query meaning remain
the consuming application's responsibility. This leaf does not navigate or call a provider.

## Message templates

`@openprim/util/template` exports `render(template, data)`, `renderHtml(template, data)` and
`escapeHtml(text)`. Both renderers replace `{{key}}` with the value of an own property of
`data` and blank a missing key. `render` inserts values as is, for plain-text bodies and
subjects. `renderHtml` escapes `& < > " '` in each value, for HTML bodies: the template is
trusted markup, the values are not. `@openprim/mail` and `@openprim/notifications` re-export
both renderers.
