# Wake decisions for job runners and alarms

`@openprim/jobs/wake` decides when a job runner or a Durable Object alarm wakes next. The host reads the clock and its sources of work, calls these functions, and sets the alarm.

## Why

An alarm that re-arms itself at a fixed short interval runs all day for an owner with nothing to do. Each empty wake is billed, and often opens a database connection that keeps the database from sleeping. The same happens on a smaller scale to blocked work that is checked at a flat interval for as long as it stays blocked. Each host that solves this alone has to get the same details right: a source that failed to answer is not idle, a wait must end at the deadline, and a wake for one kind of work must not disturb the retry of another.

## Next wake

`nextWakeAt({ now, periodMs, sources, maxIdleMs? })` returns epoch milliseconds or null. Each entry of `sources` is a `WakeReport`, a union on `state`, or `undefined`:

- `active`: the source has work due now or did work in this pass.
- `scheduled` with `dueAt`: the source holds nothing due yet, and its first pending item is due then.
- `empty`: the source holds nothing.
- `undefined`: the source cannot say. It counts as pending work. At run time `null` and a hole in the list are read the same way. The type leaves `null` out, because elsewhere in this package null means that nothing is due.

The first rule that applies decides:

1. A source is active or cannot say, or there are no sources: `now + periodMs`. An empty list says nothing about the work, so it is not taken for idleness, even with `maxIdleMs`.
2. A source is scheduled: the earliest `dueAt`, or `now` when that has passed.
3. Every source is empty: `now + maxIdleMs`, or null without `maxIdleMs`.

`periodMs` is the pace of whole passes, so under rule 1 an item due sooner than the next pass waits for it, at most `periodMs`. `maxIdleMs` applies to rule 3 only and does not shorten the wait for a scheduled item.

## Blocked work

`heldRetryDelayMs({ heldSince, now, baseMs, maxMs, deadlineAt? })` returns the milliseconds to wait before the next look: the time the work has been blocked, at least `baseMs`, at most `maxMs`, and never past `deadlineAt`. The deadline also shortens `baseMs`. At and after the deadline it returns 0, which means that the host settles the work. A `heldSince` after `now` counts as just blocked. The result may hold a fraction when an input does.

Checked again after each delay, the waits are `baseMs` twice and then double. The host stores the time of the next check. A delay computed again on an unrelated wake would push that check away.

## Shared alarms

`retryGate(stored, now)` returns `{ due: true, attempts }` from `eligibleAt` on, and `{ due: false, attempts, eligibleAt }` before it. Nothing stored is due with 0 attempts. The host computes the next wait and stores the new state only after an attempt that was due.

## Values and errors

Times are finite numbers or valid Dates, and intervals are positive finite numbers. No value is coerced. In particular a null deadline is refused, because read as 0 it would mean that the deadline has passed. `now` may not lie after the last alarm time.

Every returned time can be passed to `setAlarm`. Workers refuse a time of 0 or less, name 2189 as the last year they support, and drop fractions, which would wake just before the work is due. Results are therefore rounded up to a whole millisecond and kept between 1 and the start of 2189. A date further away, such as one that stands for "never", wakes in 2189. The sum of `now` and a held delay stays within the same bound.

Invalid input throws `JobWakeError` with code `JOB_WAKE_INVALID_INPUT` and `field`, for example `periodMs` or `sources[2].dueAt`. All reports are checked before any of them decides, so the order of the sources does not hide a bad one. `isJobWakeError` is a structural guard.

## Host duties

The host chooses every interval, nudges the runner when new work arrives, and turns a failed read into `undefined`. The module has no default intervals, timers, storage or imports. It does not change `JobRunnerDO`; a subclass opts in through `nextDueAt()`.
