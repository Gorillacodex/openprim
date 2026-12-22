---
"@openprim/util": minor
---

Add `@openprim/util/preload/document`: `createDocumentPreload({ prefetch, nonce })` makes tasks for the `@openprim/util/preload` scheduler that get the document behind a registered link, and that page's main image, before the click. Where the browser supports speculation rules, the link is marked and one static rule prefetches marked links; its text is the constant `SPECULATION_RULES`, so a Content-Security-Policy can allow it by hash. Elsewhere the optional `prefetch(href, signal)` is called. Other origins, the current page, downloads and links that open elsewhere are skipped. `createImagePreloadTask(image)` prepares an image of the current page.
