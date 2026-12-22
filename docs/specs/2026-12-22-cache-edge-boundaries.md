# Whole pages at the edge under a versioned key

`@openprim/cache/edge` stores finished responses and answers later visitors with them. The key holds the version of the content, so once the version moves no page of the old one is served.

## Why

A public page rendered for every visitor costs a render and its database reads each time. Caching it by URL is cheap and has two failure modes: the page stays after a change until its lifetime ends or a purge reaches every location, and a page made for one visitor is shown to another. This module makes both a matter of the key and of explicit consent: a change is a different key, a request takes part only when `bypass` says `false`, and a response is stored only when its own headers allow it.

## A request

`createEdgeCache({ store, version, deployId, bypass, keyParts?, background?, onFailure? }).respond(request, render)`:

1. A method other than GET, a `Range` or an `Authorization` header: `render`, untouched.
2. `bypass(request)`: anything but `false`, also a throw or a forgotten `return`: `render`.
3. `version(request)`, then `keyParts(request)`. A version of `null`, a throw, an empty version or a part that is not a string: `render`, with no read and no write. A missing tenant must not become a key that tenants share.
4. `store.match(key)`. A hit is answered without a render.
5. `render(request)`, whose response goes to the visitor and, when it may be stored, to the store.

The version is read before the render. Content that changes in between is stored under the old version, which nobody asks for again. The opposite order would store old content under the new version. The host keeps the other half of that promise: `render` sees content at least as new as the version, and a version is never used twice. A hash of the content returns to its old value when a change is undone, and a coarse timestamp is the same for two changes in one tick; either would bring back a page stored during the change. A counter or a random id per change does not.

`bypass` has no default because no default is safe: a host whose pages depend on a cookie would leak them without noticing. A missing `bypass` and an empty `deployId` are a `TypeError` at creation. `deployId` is separate from the version because a deploy changes pages without changing content.

## The key

The key is a GET request, without headers, for the page's origin and path with one query parameter. Its value is the encoded JSON of the full URL, the version, the deploy id and the sorted key parts. JSON escapes quotes and lone surrogates, so different inputs give different keys. The full URL is inside the value, so a visitor who requests the address of a stored key gets another, longer key, and no query string can imitate one. Request headers stay out because a store may act on them (`Range`, `If-None-Match`). The fragment is left out.

A store can still mix keys up: one that is set to ignore query strings sees one entry for all versions and tenants, and a store shared with other code can hold a response this cache did not write. So the stored copy names its key, and any other copy is a miss.

## The stored copy

| Part | Value |
| --- | --- |
| Status | 200 |
| `Cache-Control` | `s-maxage` with the lifetime of the page |
| One internal header | The key, and the page's status, status text and headers, as ASCII JSON |
| Body | The complete bytes |

The store therefore acts on nothing but the lifetime: not on the page's own `Cache-Control`, CDN header, `ETag`, `Vary`, `Expires` or `Location`. A hit is rebuilt from the internal header alone, so the visitor gets the page's headers, and neither the ones the store removes (`Cache-Tag`) nor the ones it adds (`Age`, a cache status) make a difference. The header is removed from every rendered response, on every path, and is never read from a request.

The copy is taken before `respond` returns. What the host then does to the answer, such as adding a cookie, does not reach the store.

## What may be stored

- The lifetime is `sharedMaxAge(response.headers)` from `@openprim/util/http-cache-headers`. There is no TTL option: two sources of truth would disagree.
- Statuses 200, 301, 308, 404 and 410: answers that change only when the content does. 302, 303 and 307 often depend on the visitor, 206 is a part, and errors pass.
- No `Set-Cookie`.
- `Vary` may name `Accept-Encoding` only, and there is no `Content-Encoding`. An unencoded body suits every visitor. Every other name is refused, with no option to declare it covered: Cloudflare's cache does not consider `Vary` by default and its `put` throws on `Vary: *`, so nothing after this check would catch a wrong declaration. A host that negotiates by a header puts the result in `keyParts` and adds `Vary` to the answer of `respond`.

`sharedMaxAge` answers `null` whenever it is in doubt. It assumes no CDN, so of several CDN headers all must allow sharing and the shortest lifetime counts. `no-cache` in `Cache-Control` refuses even beside a CDN header with a lifetime. A strict reading of RFC 9213 would let the CDN header win; the cost of refusing is a render, the cost of a wrong guess is a page that should not have been shared.

## The body

The copy is a clone that is read to its end before `put` is called. A body that fails midway is therefore never stored, whatever the store does with a failing stream, and `put` gets a body of known length. The visitor's stream is not delayed, and a visitor who leaves does not cut the copy short. The price is that the page is held in memory once.

With `background` the write is handed over as a promise that never rejects, and the visitor reads while the page is rendered. Without it `respond` waits for the write. The alternative, detached work, is lost without a trace on a runtime that stops after the response, and nobody would notice that nothing is cached.

## Failures

| What fails | The visitor gets | `onFailure` operation |
| --- | --- | --- |
| `bypass`, `version`, `keyParts` | A render, no read and no write | the same name |
| `store.match`, or a stored copy that cannot be read | A render, which is stored | `match` |
| Reading the page's body for the copy | The page, with the same error in its body | `body` |
| `store.put` | The page | `put` |
| The `background` hook throws | The page; the write runs on | `background` |
| `render` | Its own error; nothing is stored | none |

The hook receives `{ operation, url, error }` with the original error and the URL with its query string. Its own errors, thrown or rejected, are ignored. This module sets no timeouts.

## Stores

- `cloudflareEdge(cache, ctx)` in `@openprim/cache/edge/cloudflare` gives `store` and `background` from `caches.default` or a named cache and the `ExecutionContext`. It takes both as arguments, with structural types, so it imports nothing from the platform. The limits of the Cache API are in the package README.
- `createMemoryEdgeStore({ maxEntries, now? })` in `@openprim/cache/edge/memory`: one process, for tests and development. `maxEntries` is required; the entry stored first is dropped when it is full. It reads the lifetime from the stored copy's `Cache-Control` as a real store does.

`@openprim/cache/edge` imports no store; `tools/bundle-check.mjs` checks it.

## Not included

- Joining concurrent misses: on Workers a response belongs to the request that created it.
- Purging by tag, serving stale pages, and cached personal pages.
- Answering `If-None-Match` with 304, and an `Age` header on hits. A browser lifetime starts when the visitor gets the page.
- Honouring a visitor's `Cache-Control: no-cache`, which would let anyone cause renders.
