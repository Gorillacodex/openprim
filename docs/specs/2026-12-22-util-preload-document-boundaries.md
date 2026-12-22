# Preparing the next document before the click

`@openprim/util/preload/document` makes tasks for the existing scheduler that get the document behind a link, and that page's main image. It adds no scheduling, intent or network policy of its own.

## Why

`@openprim/util/preload` decides when work runs, but every host writes the work itself. For a site made of server-rendered documents that work is always the same, and easy to get wrong: other origins, the current page or links with side effects are fetched, or one speculation rule is written per link, whose changing text no hash in a strict Content-Security-Policy can allow.

## Contract

- `createDocumentPreload({ prefetch?, nonce? })` returns `{ task(link, image?), dispose() }`.
- `createImagePreloadTask(image)` is the image part alone, for images of the current page.
- `PREFETCH_ATTRIBUTE` and `SPECULATION_RULES` are constants. A test pins the hash of the text, because changing it breaks the policy of hosts that allow it by hash.
- Invalid options are a `PreloadError` with code `invalid-options`, an invalid link or image one with `invalid-task`. There is no new error class.

| Situation when a task runs | Document | Image |
| --- | --- | --- |
| Speculation rules are supported | The rule is in the page once, the link is marked, `prefetch` is not called | Loaded |
| They are not, or the page refuses the script text | `prefetch(href, signal)`, if the host gave one | Loaded |
| Other origin, not http(s), current page, `download`, another `target`, unusable address | Skipped | Skipped |
| Ready already, or on its way through another link | Rule: marked again, which changes nothing. `prefetch`: not called | Not loaded |
| One part fails | The other finishes. The task fails, and the next run repeats only the failed part | the same |
| Canceled or past the deadline | A mark stays. `prefetch` sees its signal abort and may be called again | The request is dropped, the handlers are removed, and it may be loaded again |
| Disposed, no `document`, or the signal is already aborted | Nothing | Nothing |

## Decisions

- **One rule and an attribute.** The rule selects marked links, so its text never changes and one hash allows it. Marking a link is the request.
- **Prefetch, not prerender.** A prerender runs the next page's scripts before the visitor went there.
- **`ready` on the rules path means that the browser was asked.** A page cannot observe the prefetch, and the browser may decline it.
- **The mark stays after the task.** The HTML standard cancels a prefetch once no link in the page matches the rule. For the same reason a marked link is not remembered by address: a new element for the same page has to be marked too.
- **At most 50 marks per instance,** the oldest go first. Chrome holds 50 prefetches of this eagerness, and removing one makes room.
- **A mark is dropped when the link changes.** The browser would fetch a marked link's new address without the scheduler, and pages reuse link elements for other addresses. A `MutationObserver` on `href`, `target` and `download` removes the mark right after the change, and the next run decides again. The browser may look at its rules first, so an element that may later lead to an unsafe address should not be registered.
- **The address is read when the task runs,** together with every check, since the browser also uses the current one. The task's key is a number: the scheduler needs a key that stays the same and is at most 512 characters.
- **A failed part may be asked for again,** as in the scheduler. Only a visitor's next hover or the host causes it, never a timer.
- **Memory is bounded.** An instance remembers 256 prefetched pages and loaded images. A forgotten one is prepared again when asked for.
- **The rule is shared.** Instances use one script, which leaves with the last of them. One that the host put in its HTML is used and never removed.
- **The image goes through an image element** with `crossOrigin`, `sizes` and `srcset` set before `src`, so the browser chooses and requests the file as the next page will.

## Limits

- `HTMLScriptElement.supports('speculationrules')` does not say whether rules can select links. Chrome 109 to 120 and Firefox's preview builds have rules without that, so there neither the rule nor `prefetch` gets the document. Checked in MDN's compatibility data on 2026-12-22.
- When a Content-Security-Policy blocks the script, nothing is prefetched and `prefetch` is not called.
- The HTML standard defines speculation rules for top-level pages only, so inside a frame a browser can ignore them.
- On the rules path a task ends when its link is marked. The scheduler's `concurrency` does not limit the browser's prefetches, and `clear()` does not take one back. `dispose()` here does.
- A page is not prepared again when the browser has dropped it because of its age. The click is then an ordinary request.

## Left to the host

- Which links are safe to fetch unasked, and which image is the next page's main one.
- When to start: intent, warm-up, readiness and network policy, through the existing modules.
- Cache headers that let a `prefetch` be reused.

Not included: prerendering, finding links, and detecting the largest contentful paint.
