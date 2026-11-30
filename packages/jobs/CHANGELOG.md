# @platform-modules/jobs

## 0.1.2

### Patch Changes

- Updated dependencies [44d1826]
  - @platform-modules/db@0.8.0

## 0.1.1

### Patch Changes

- Updated dependencies [0f39d07]
- Updated dependencies [9dd4758]
  - @platform-modules/db@0.7.0

## 0.1.0

### Minor Changes

- 0aefe5a: Add deliberate bounded retry of a terminal original leased job, preserving its payload, attempt history and native worker fencing.
- 5baae38: Add optional database job leases over the existing poller, with stale-owner fencing, monotone renewal and bounded native crash recovery.

### Patch Changes

- @platform-modules/db@0.6.1

## 0.0.6

### Patch Changes

- Updated dependencies [04866bc]
  - @platform-modules/db@0.6.0

## 0.0.5

### Patch Changes

- Updated dependencies [f498d41]
  - @platform-modules/db@0.5.0

## 0.0.4

### Patch Changes

- 801cad3: Preserve adopter compatibility while validating the modernization against newer peer majors: Google GenAI 1/2, Cloudflare Workers types 4/5, ioredis 5/6, Postmark 4/5, and web-vitals 4-6. The implementation remains compatible with both the previous supported peer line and the newly tested line instead of forcing an unnecessary breaking peer floor.
- Updated dependencies [1fd8651]
  - @platform-modules/db@0.4.0

## 0.0.3

### Patch Changes

- Updated dependencies [df32439]
  - @platform-modules/db@0.3.0

## 0.0.2

### Patch Changes

- Updated dependencies [f895518]
  - @platform-modules/db@0.2.0

## 0.0.1

### Patch Changes

- d72b1ba: Initial publish — first versioned release.
- Updated dependencies [d72b1ba]
  - @platform-modules/db@0.0.1
