# Document preload verification

1. The rule (jsdom, a fake `supports()`): the exact text by a pinned hash; one script for many links and instances; the nonce; a script the host put in its HTML is used and stays; it comes back when removed; it leaves with the last instance; a page that refuses the text gets `prefetch`.
2. Marks: only links whose task ran; a new link to the same page; the last 50; dropped when `href`, `target` or `download` changes, kept when the page stays the same.
3. `prefetch`: used when `supports()` is missing, says no or throws; called once for a page that is ready or on its way; called again after a failure or a cancel, also when the canceled call ignores its signal; bounded memory.
4. Skipped links: every row of the list in the README, on both paths, with no image either; the address is read when the task runs.
5. The image: attributes set before `src`; an address, an object or a function; none; loaded once; cancel, deadline and failure; each part fails without the other.
6. With the real scheduler: hover through `bindPreloadIntent` with an address over 512 characters; nothing happens while the policy holds back.
7. `dispose()` restores the page and is final. Without a `document` (Node environment, separate file) the import reads no browser global and tasks do nothing.
8. Break each guarantee in the source once and see a test fail. Run the package's build, typecheck and tests.
