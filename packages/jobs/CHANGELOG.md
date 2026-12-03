# @openprim/jobs

## 0.2.0

### Minor Changes

- a6d86c2: `JobRunnerDO`: `nudge(at)` makes sure an alarm is pending no later than `at`, and `alarm()` re-arms at the new overridable
  `nextDueAt()` (default unchanged: `REARM_DELAY_MS` from now while any backlog remains). A runner whose backlog holds work due
  later returns its earliest due time and sleeps until then, instead of waking every `REARM_DELAY_MS` to find nothing due.
- a84e4be: Add `@openprim/jobs/retry` for transactional job insertion, fenced attempts, and event-driven
  wakes. A handler can persist an explicit retry deadline or use the existing attempt-based backoff.
  The next wake is the earliest pending deadline or lease expiry.

### Patch Changes

- a92289a: Every export of these packages now also has a `"default"` condition pointing at the same ESM file as `"import"`. CommonJS-based loaders, such as the one drizzle-kit uses to read schema files, can now resolve them (with only `"import"` they failed with `ERR_PACKAGE_PATH_NOT_EXPORTED`). ESM consumers are unaffected.
- Updated dependencies [d5c8c03]
- Updated dependencies [a92289a]
  - @openprim/db@0.2.0

## 0.1.0

- Initial npm release under the `@openprim` scope.

## Before the npm release

### 0.1.2

#### Patch Changes

- Updated dependencies [44d1826]
  - `db` (0.8.0)

### 0.1.1

#### Patch Changes

- Updated dependencies [0f39d07]
- Updated dependencies [9dd4758]
  - `db` (0.7.0)

### 0.1.0

#### Minor Changes

- 0aefe5a: Add deliberate bounded retry of a terminal original leased job, preserving its payload, attempt history and native worker fencing.
- 5baae38: Add optional database job leases over the existing poller, with stale-owner fencing, monotone renewal and bounded native crash recovery.

#### Patch Changes

- `db` (0.6.1)

### 0.0.6

#### Patch Changes

- Updated dependencies [04866bc]
  - `db` (0.6.0)

### 0.0.5

#### Patch Changes

- Updated dependencies [f498d41]
  - `db` (0.5.0)

### 0.0.4

#### Patch Changes

- 801cad3: Preserve adopter compatibility while validating the modernization against newer peer majors: Google GenAI 1/2, Cloudflare Workers types 4/5, ioredis 5/6, Postmark 4/5, and web-vitals 4-6. The implementation remains compatible with both the previous supported peer line and the newly tested line instead of forcing an unnecessary breaking peer floor.
- Updated dependencies [1fd8651]
  - `db` (0.4.0)

### 0.0.3

#### Patch Changes

- Updated dependencies [df32439]
  - `db` (0.3.0)

### 0.0.2

#### Patch Changes

- Updated dependencies [f895518]
  - `db` (0.2.0)

### 0.0.1

#### Patch Changes

- d72b1ba: Initial publish — first versioned release.
- Updated dependencies [d72b1ba]
  - `db` (0.0.1)
