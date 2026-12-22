# Visible poll verification

1. Interval (fake timers, jsdom): the first run after one interval; the next wait from the end of a slow run; `immediate`; the first run may use the handle; a poll stopped in the same tick never runs. 0, negative, NaN, infinite, 2^31, 2^31 - 0.5 and a string are a `RangeError`; 2^31 - 1 is accepted and does not fire at once; 1.5 is rounded up.
2. Visibility: nothing runs while hidden; one run when shown after a due run; otherwise the original due time; many flips before, when due and during a run add nothing; a run in flight survives hiding; a suspended timer; a clock set back; created hidden with `immediate`; a `document` whose visibility cannot be read or observed.
3. `refresh()`: runs now and restarts the interval; shares a run in flight; runs once after a hidden tab is shown.
4. `stop()`: no timer or listener left, idempotent, aborts a run in flight, reports nothing afterwards.
5. Failures: a throw and a rejection reach `onError` and polling goes on; an `onError` that is absent, throws or rejects leaves no unhandled rejection; one that never settles does not hold the poll up; `stop()` and `refresh()` from `onError`.
6. Without a `document` (Node environment, separate file): the import reads no browser global; the handle is inert; invalid options are still refused.
7. Break each guard in the source once and see a test fail. Run the package's build, typecheck and tests.
