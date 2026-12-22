# Polling only from a visible tab

`@openprim/util/visible-poll` calls a host function at an interval while the browser tab is shown. It has no dependency and no framework binding.

## Why

A poll written with `setInterval` has two costs. It keeps asking from tabs nobody looks at, so the load on the server follows the number of open tabs instead of the number of readers. And it starts a request whether or not the last one was answered, so a slow server gets more requests at once exactly when it is slow, and answers can arrive out of order.

## Contract

`createVisiblePoll(run, { intervalMs, immediate?, onError? })` returns `{ refresh(), stop() }`.

| Situation | Behaviour |
| --- | --- |
| Created | The first run is due after `intervalMs`, or at once with `immediate: true` (default false). |
| A run settles | The next wait of `intervalMs` starts then, so runs never overlap. |
| The tab is hidden | No run starts. A run already in flight is left to finish. |
| The tab is shown, a run came due while hidden | One run at once, however many intervals passed. |
| The tab is shown, none came due | The original due time stands. |
| `refresh()` | Runs now and restarts the interval. |
| `refresh()` during a run, also from `run` or `onError` | Shares that run: no second one starts, and the interval restarts when it settles. Its answer may predate the call. |
| `refresh()` in a hidden tab, no run in flight | Marks a run due, so one run starts when the tab is shown. |
| `run` throws or rejects | `onError` gets the value once, and polling goes on at the same interval. Without `onError` the failure is ignored. |
| `onError` throws or rejects | Ignored. The poll does not wait for it. |
| `stop()` | Final and idempotent: clears the timer and the listener, aborts the signal of a run in flight and ignores its outcome. |
| No `document` when created | An inert handle: no timer, no run, both methods do nothing. |
| Visibility cannot be read or observed | The tab counts as shown. |

`intervalMs` is a positive finite number, rounded up to a whole millisecond, at most 2^31 - 1. Anything else is a `RangeError`, also without a `document`: timers fire a longer delay at once, which would turn a long interval into a tight loop. A `run` or `onError` that is not a function is a `TypeError`.

## Decisions

- **`refresh()` obeys a hidden tab.** One rule without an exception (nothing starts while hidden) is easier to rely on, and the reader sees a fresh answer when they look.
- **`refresh()` returns nothing.** A promise could stay pending for as long as the tab is hidden. A host that shows progress does so in `run`.
- **Without a `document` nothing runs.** A server render must not leave a timer behind, and a worker cannot see whether its page is shown, so neither can be served correctly here.
- **A run starts in a microtask,** so an immediate first run can use the handle, and a poll stopped in the same tick never asks.
- **The clock only brings a run forward.** The timer decides when a run is due. The wall clock is read when the tab is shown, because a suspended tab's timer may be late, so a clock that is set back cannot hold the poll up.

## Left to the host

- The interval, which is a policy number.
- A deadline for each run. A run that never settles ends the polling, since a second run would overlap it.
- Backoff after failures, a pause while offline, and one poll shared between tabs.
- Starting and stopping with a component's lifecycle.
