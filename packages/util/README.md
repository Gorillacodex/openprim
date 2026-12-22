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

## Polling from a browser tab

`@openprim/util/visible-poll` exports `createVisiblePoll(run, { intervalMs, immediate, onError })`, which returns
`{ refresh(), stop() }`. It runs nothing while the tab is hidden and never runs twice at the same time.

```ts
import { createVisiblePoll } from '@openprim/util/visible-poll'

const poll = createVisiblePoll(async (signal) => {
  const response = await fetch('/api/unread', { signal })
  if (!response.ok) throw new Error('unread count unavailable')
  showUnread(await response.json())
}, { intervalMs: 30_000, immediate: true, onError: reportError })

poll.refresh() // after the user did something that changes the answer
poll.stop() // when the view goes away
```

- `run` may be sync or async. The next wait starts when a run settles. A run that never settles ends the polling, so give
  it a deadline of its own, for example `AbortSignal.any([signal, AbortSignal.timeout(10_000)])`.
- A run that comes due while the tab is hidden happens once, as soon as the tab is shown. If none came due, the rest of the
  interval is waited out. A run in flight when the tab hides is left to finish.
- `immediate` (default false) makes the first run due at once instead of after one interval.
- `refresh()` runs now and restarts the interval. During a run it shares that run, whose answer may predate the call. This
  includes a call from `onError`, which is therefore not a retry. In a hidden tab with no run in flight, it runs once when
  the tab is shown.
- `stop()` is final: it aborts `signal`, and nothing runs or is reported afterwards.
- A run that throws or rejects goes to `onError`, and polling goes on at the same interval. Without `onError` the failure
  is ignored, and so is a failure of `onError` itself.
- `intervalMs` is a positive finite number of milliseconds, rounded up, at most 2^31 - 1, otherwise a `RangeError`:
  browsers and Node fire a longer timer at once.
- Without a `document` (server rendering, workers) the handle is inert: no timer and no run, not even for `refresh()`.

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
