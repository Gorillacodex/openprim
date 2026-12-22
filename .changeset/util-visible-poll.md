---
"@openprim/util": minor
---

Add `@openprim/util/visible-poll`: `createVisiblePoll(run, { intervalMs, immediate, onError })` calls `run` at an interval only while the browser tab is shown and never overlaps itself. A run that comes due in a hidden tab happens once when the tab is shown. The handle has `refresh()` (run now, or share the run in flight) and `stop()` (final, aborts a run in flight). A failed run goes to `onError` and polling goes on. Without a `document` the poll is inert, and an `intervalMs` that is not positive and finite or is above 2^31 - 1 ms is a `RangeError`.
