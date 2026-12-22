# Work only when there is something to do

Two pieces of code kept working with nothing to do: the unread-count poll of `@openprim/notifications-react` in a hidden tab, and the default alarm of `@openprim/jobs/do-runner` over a backlog with nothing ready.

## Unread-count polling

`useNotifications(client, { pollMs })` keeps its signature. In a visible tab the first poll is `pollMs` after mount and polls start `pollMs` apart.

- While `document.visibilityState` is `hidden` no poll is sent. When a poll comes due in a hidden tab the timer stops too, so the tab does no work at all until it is visible again.
- When the tab becomes visible and a poll came due in the meantime, one is sent at once and the next follows `pollMs` later. A tab hidden only between two polls keeps its schedule.
- At most one poll request runs at a time, also across a change of `pollMs`. A poll that comes due while the last one is unanswered is skipped, not queued. The hook sets no request deadline: a client whose `unreadCount()` never settles gets no further polls, so deadlines belong in the client.
- Unmounting or changing `pollMs` clears the timer and the listener, and a later answer or failure of the old poll is ignored.
- Without a `document` the tab counts as visible.
- The first load (the first page and the count) and `reload()` are not polls. They run whatever the visibility.

`openprim-no-set-interval-client` (`.ts` and `.tsx`) is a repository AST rule that refuses `setInterval(...)`, `window.setInterval(...)` and `globalThis.setInterval(...)` in `packages/*-react/src`, tests excepted. Chained `setTimeout` makes the hidden-tab and overlap decisions explicit.
