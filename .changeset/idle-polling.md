---
"@openprim/jobs": minor
"@openprim/notifications-react": patch
---

`@openprim/jobs/do-runner`: the default `nextDueAt()` of `JobRunnerDO` backs off while nothing is ready. When `pullNext()` returned null and `hasBacklog()` is still true, the next alarm doubles from `REARM_DELAY_MS` (1.5 s) on each such tick in a row, up to the new export `REARM_MAX_DELAY_MS` (60 s); a tick that found work, or that threw, goes back to 1.5 s. Before, a backlog holding only jobs scheduled for later woke the Durable Object every 1.5 s. **The trade-off: with the default, a job scheduled for later, or work added without a `nudge()`, may start up to 60 s after it is due.** Override `nextDueAt()` with the earliest due time to be exact; the default is best effort and starts its back-off again after an eviction.

With the default, `nudge()` without an argument now brings a pending alarm that is more than 1.5 s and at most 60 s away forward to now, so new work does not wait for a backed-off alarm, also on a fresh instance after an eviction. This includes an alarm set by `nudge(at)` in that range. The runner remembers the displaced time and arms it again, also when `hasBacklog()` is false, at the cost of at most one extra wake per displaced alarm. The time is held in memory: after an eviction while an earlier alarm is pending, the next alarm depends on `hasBacklog()`. Runners that override `nextDueAt()` or `runNext()` are unchanged.

`@openprim/notifications-react`: `useNotifications({ pollMs })` no longer polls from a hidden tab. A poll that comes due while the tab is hidden is sent once when the tab is visible again, and polling continues every `pollMs` from there. A poll that comes due while the last one is unanswered is skipped, so there is never more than one poll request at a time. In a visible tab the schedule is unchanged. A client whose `unreadCount()` throws synchronously now sets `error` instead of raising an uncaught exception.
