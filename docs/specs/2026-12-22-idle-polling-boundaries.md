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

## Default alarm of `JobRunnerDO`

`nextDueAt()` overridden with the exact due time stays the recommended way and is unchanged. The default knows only that `hasBacklog()` is true, and re-arming every `REARM_DELAY_MS` (1.5 s) over a backlog that holds only later work is up to 57,600 wakes a day.

How long a runner may wait instead is host policy, because the wait is also how late a job can start: a minute can suit jobs scheduled to the minute and is wrong for jobs scheduled to the second. So the runner sets it with `maxIdleDelayMs()`, and the default is `REARM_DELAY_MS`: a runner that sets nothing behaves as before, `nudge()` included.

| The tick | Default re-arm while `hasBacklog()` is true, never more than `maxIdleDelayMs()` |
| --- | --- |
| found work | `REARM_DELAY_MS` |
| threw | `REARM_DELAY_MS` |
| found nothing, the nth such tick in a row | `REARM_DELAY_MS * 2^n`; with a limit of 60,000: 3, 6, 12, 24, 48, 60, 60 s |
| ran an own `runNext()` that did not call the default one | `REARM_DELAY_MS` |

- The limit is asked on every tick, so it may depend on what is queued. A value under `REARM_DELAY_MS` shortens every tick. A value that is not positive and finite is a `RangeError`.
- An empty backlog arms nothing, as before, apart from a displaced wake (see below). It ends the run of idle ticks.
- The count is in memory, so an eviction starts it again.
- An own `runNext()` that calls the default one several times in a tick is idle only if none of the calls found work.

### `nudge()` without an argument

It ensures that an alarm is pending. With a limit above `REARM_DELAY_MS` it also brings a backed-off alarm forward to now, or new work would wait for it. The runner has only the stored alarm to go by after an eviction, so the rule reads nothing else: an alarm more than `REARM_DELAY_MS` and at most `maxIdleDelayMs()` away is a backed-off one.

The new time is never less than `REARM_DELAY_MS` after the last tick. Otherwise a host that calls `nudge()` on every request would wake the runner once per request while nothing is ready, where the flat re-arm woke it every 1.5 s. The time of the last tick is held in memory, so the first `nudge()` after an eviction is not held back.

- An alarm at most `REARM_DELAY_MS` away stays, as before.
- An alarm further away than the limit does not come from the back-off, unless the limit was lowered since. It was set by `nudge(at)` and stays, as before; `nudge(Date.now())` advances it.
- An alarm in between that `nudge(at)` set is brought forward too. Its wake is kept, as follows.

### Displaced wakes

The runner remembers the time of each alarm that `nudge()` displaced, except its own last re-arm: `nextDueAt()` is asked again after the next tick, so that one needs no memory. A tick first forgets the times that have passed. After its work it arms the earliest of the others again, also when `hasBacklog()` is false and when the tick threw. An earlier `nextDueAt()` still goes first; the displaced time stays remembered for a later tick. If arming a displaced time moves an alarm that `nudge(at)` set during the tick, that alarm is remembered too. `nudge(at)` itself remembers nothing, as before.

- The cost is at most one extra wake per remembered alarm. A fresh instance cannot tell a backed-off alarm of the evicted one from an alarm that `nudge(at)` set, so it remembers both. A drained runner stops waking after the last displaced time.
- The times are held in memory. An eviction while an earlier alarm is pending loses them, and the next alarm then depends on `hasBacklog()`. After `nudge()` that earlier alarm fires within `REARM_DELAY_MS`, so the gap is short; it lasts longer while ready work keeps re-arming every `REARM_DELAY_MS`.

`hasBacklog()` should still be true while any work remains, work due later included. The default re-arm stops once it is false, and only one alarm is stored: `nudge(at)` does nothing while an earlier one is pending.
