---
"@openprim/jobs": minor
---

Add `@openprim/jobs/wake`: pure functions that decide when a job runner or an alarm wakes next. `nextWakeAt` takes a report from each source of work (`active`, `scheduled` with `dueAt`, `empty`, or `undefined` when the source cannot say) and returns the next wake in epoch milliseconds, or null when every source is empty, so an idle `JobRunnerDO` sets no alarm and a job due in an hour causes one wake. An optional `maxIdleMs` adds a safety wake for an idle owner. `heldRetryDelayMs` spaces out the checks of blocked work: the wait doubles between `baseMs` and `maxMs` without a stored counter and never passes the deadline. `retryGate` keeps a stored retry from running early, or waiting longer, when a shared alarm wakes for other work. Invalid input throws `JobWakeError` (`JOB_WAKE_INVALID_INPUT`, structural guard `isJobWakeError`). Existing entrypoints are unchanged.
