---
'@openprim/jobs': minor
---

`JobRunnerDO`: `nudge(at)` makes sure an alarm is pending no later than `at`, and `alarm()` re-arms at the new overridable
`nextDueAt()` (default unchanged: `REARM_DELAY_MS` from now while any backlog remains). A runner whose backlog holds work due
later returns its earliest due time and sleeps until then, instead of waking every `REARM_DELAY_MS` to find nothing due.
