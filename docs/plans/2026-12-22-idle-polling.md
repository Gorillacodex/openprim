# Idle work verification

1. With fake timers and a stubbed `visibilityState`: an hour hidden sends no poll and leaves no timer; becoming visible after a poll came due sends exactly one at once and the next `pollMs` later; a tab hidden only between two polls keeps its schedule.
2. With a request the test answers by hand: no second poll while it is unanswered, neither on the timer, nor on becoming visible, nor after `pollMs` changes; the answer to a poll from before the change is ignored; polls start `pollMs` apart whatever the answer time. A client that throws sets `error` and is asked again. Unmounting a hidden tab leaves no timer and no listener. Polling works with `document` undefined.
3. The `setInterval` rule fires on its `.ts` and `.tsx` fixtures and on the hook as it was, and is clean on every `packages/*-react/src` with the hook as it is.
