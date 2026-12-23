# @openprim/util

## 0.4.2

### Patch Changes

- 3dd68e8: Add a homepage and keywords, so the package is easier to find on npm, and link the README to its page on openprim.net.

## 0.4.1

### Patch Changes

- b49a97e: `@openprim/util` installs without other packages. The HTML parser that `renderHtml` uses ships inside it, with its licences in `THIRD_PARTY_LICENSES.txt`.

## 0.4.0

### Minor Changes

- e099997: Add `@openprim/cache/edge`: `createEdgeCache({ store, version, deployId, bypass, keyParts, background, onFailure })` with `respond(request, render)`, which caches whole responses under a key that holds the content version, so a change of the content needs no purge. A response is stored only when its own headers allow a shared cache, for the lifetime they name; responses with `Set-Cookie`, `private`, `no-store`, `no-cache`, `Content-Encoding` or a `Vary` other than `Accept-Encoding` never are, nor is a body that ends in an error. `bypass` is required and says which requests must not use the cache. A failing store never changes an answer. `@openprim/cache/edge/cloudflare` adds `cloudflareEdge(cache, ctx)` for the Workers Cache API, and `@openprim/cache/edge/memory` adds `createMemoryEdgeStore({ maxEntries, now })` for tests and development.
  
  Add `sharedMaxAge(headers)` to `@openprim/util/http-cache-headers`: how many seconds a shared cache may keep a response, read from the headers `cacheHeaders` writes for every CDN profile, or `null` when it may not share it.
- 2a8b580: Add `@openprim/util/preload/document`: `createDocumentPreload({ prefetch, nonce })` makes tasks for the `@openprim/util/preload` scheduler that get the document behind a registered link, and that page's main image, before the click. Where the browser supports speculation rules, the link is marked and one static rule prefetches marked links; its text is the constant `SPECULATION_RULES`, so a Content-Security-Policy can allow it by hash. Elsewhere the optional `prefetch(href, signal)` is called. Other origins, the current page, downloads and links that open elsewhere are skipped. `createImagePreloadTask(image)` prepares an image of the current page.

### Patch Changes

- de03bed: Add a description, so you can see what the package does on npm.

## 0.3.0

### Minor Changes

- 56b13db: Add `@openprim/util/budget`: `createBudget({ scope, limits })` caps how many costly actions (database connections, storage writes, mails, outside calls) one request or job may make. `charge(resource, amount)` counts before the action or throws `BudgetExceededError` and counts nothing; `run` charges and then calls the action; `used`, `remaining` and `snapshot` read the counts. Resource names are inferred from the limits, and an unknown resource or an amount that is not a positive safe integer throws instead of passing. Counting is synchronous and in memory, so concurrent work in one request cannot pass the limit.
- 8567d13: Add `@openprim/util/outbound-fetch`: one outbound request with `redirect: 'manual'` (Cloudflare Workers refuse `redirect: 'error'` with a TypeError before any request), any 3xx or opaque redirect turned into `OutboundFetchError('redirect')` without following it, an optional request deadline (ended when the response arrives) and caller signal, bounded body reads with their own deadline (`remainingMs` gives what is left of a budget), deadlines that hold against a transport ignoring its signal and are refused above 2^31 - 1 ms (`OUTBOUND_MAX_TIMEOUT_MS`), typed `network` / `deadline` / `canceled` failures, an injectable fetch, and bounded body reads (16 MiB by default). The Google adapter (models.list and generateContent), the Resend adapter, the PayPal payout, subscription and refund requests and the Morning document reader now send through it, so they work inside Workers; before, every one of their requests failed there. The Google adapter also maps an HTTP 400 naming an invalid key (reason `API_KEY_INVALID` or "API key not valid") to `AuthError`, and a redirect to `FatalError`. A redirect answer to Resend is a non-retryable `MailProviderError`.
- 987b8dd: Add `@openprim/util/visible-poll`: `createVisiblePoll(run, { intervalMs, immediate, onError })` calls `run` at an interval only while the browser tab is shown and never overlaps itself. A run that comes due in a hidden tab happens once when the tab is shown. The handle has `refresh()` (run now, or share the run in flight) and `stop()` (final, aborts a run in flight). A failed run goes to `onError` and polling goes on. Without a `document` the poll is inert, and an `intervalMs` that is not positive and finite or is above 2^31 - 1 ms is a `RangeError`.

## 0.2.0

### Minor Changes

- c4abba1: Add `@openprim/util/template` for plain text and HTML messages. Plain-text consumers can import `render` directly from `@openprim/util/template/text`. `renderHtml` escapes `{{key}}` values in ordinary HTML text. Slots inside markup syntax, attributes or special HTML contexts raise `HtmlTemplateContextError` with code `UNSAFE_HTML_TEMPLATE_CONTEXT`. `@openprim/mail` and `@openprim/notifications` re-export both renderers.

  `notify` now escapes text slots in `template.html` and rejects invalid slot positions before delivery. Hosts that previously interpolated attributes, such as `href`, should use a context-aware renderer and pass the finished HTML. Subjects and text bodies continue to use plain-text interpolation. Both renderers use only own data properties.

### Patch Changes

- a92289a: Every export of these packages now also has a `"default"` condition pointing at the same ESM file as `"import"`. CommonJS-based loaders, such as the one drizzle-kit uses to read schema files, can now resolve them (with only `"import"` they failed with `ERR_PACKAGE_PATH_NOT_EXPORTED`). ESM consumers are unaffected.

## 0.1.0

- Initial npm release under the `@openprim` scope.

## Before the npm release

### 0.6.0

#### Minor Changes

- d265c67: Share the existing bounded relative URL boundary and support safe same-origin payment continuations without allowing absolute HTTP redirects.

### 0.5.0

#### Minor Changes

- ef125bd: Add dependency-free bounded preparation scheduling and native browser policy/intent bindings. Extend query-react/prefetch to use client-scoped scheduling and actual query freshness instead of a module-lifetime attempted-key Set. Include explicit query tasks, cancellation/timeout outcomes and plain browser/React consumer coverage. Existing two-argument intent hooks remain callable; later intent now correctly retries failed or stale data preparation.

### 0.4.0

#### Minor Changes

- fd62ea1: Add the framework-neutral shared realtime browser client, make the React package a binding over that client, and add typed config, structured logger, transport-neutral error reporter, and atomic-store idempotency utility capabilities.

### 0.3.0

#### Minor Changes

- a708afa: Publish `http-cache-headers` leaf (`cacheHeaders`, `etagFrom`, `notModified`, `CacheHeaderError`) under `./http-cache-headers` subpath. #86 shipped no changeset; registry 0.2.0 predates the leaf.

### 0.2.0

#### Minor Changes

- 7d474ec: Add the `./memo` seam: a bounded LRU `memoize` with a stable, key-order-insensitive default key — the R3 hard-floor fix for unbounded request-keyed native memoization. `i18n` formatter/plural caches migrate onto it (swap-survival, no public API change).

### 0.1.0

#### Minor Changes

- c80eaad: Add `hmacSign`/`hmacVerify` to `util/crypto` — HMAC-SHA-256 over Web-Crypto, URL-safe base64 signatures, constant-time verify via `timingSafeEqual`. Fail-closed: signing throws on an empty secret, verify returns false (never throws). Backs signed time-trap tokens (forms anti-spam) and any signed-token need.
- 324de71: Add Wave-2 CMS capability leaves (zero-dep, web-standard): `util/health` (`HealthCheck`/`HealthResult` contract + `aggregateHealth` — settled, never-throws availability floor, worst-status rollup; a _thrown_ check is scrubbed to a generic `detail:'check failed'` so a host-composed probe cannot leak a provider secret — info-disclosure floor), `util/maintenance` (`maintenanceGuard` pure verdict with a non-negotiable `admin`/`owner` operator-escape hard floor), and the root `errorCopy`/`DEFAULT_ERROR_COPY` host-overridable error-page copy map (always resolves, 500 fallback).

### 0.0.1

#### Patch Changes

- d72b1ba: Initial publish — first versioned release.
