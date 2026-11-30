# @platform-modules/comments

## 0.2.5

### Patch Changes

- Updated dependencies [9e25c85]
  - @platform-modules/ai@0.6.0

## 0.2.4

### Patch Changes

- Updated dependencies [c841ac2]
  - @platform-modules/ai@0.5.0

## 0.2.3

### Patch Changes

- Updated dependencies [44d1826]
  - @platform-modules/db@0.8.0

## 0.2.2

### Patch Changes

- Updated dependencies [0f39d07]
- Updated dependencies [9dd4758]
  - @platform-modules/db@0.7.0

## 0.2.1

### Patch Changes

- Updated dependencies [095e0bd]
  - @platform-modules/ai@0.4.0

## 0.2.0

### Minor Changes

- 6fabbe2: Harden shared evaluation policy and explicit Cloudflare REST transport. Add the privacy-safe comments decision bridge, bounded classifier control and atomic snapshot reclassification. Remove the pre-1.0 AiClassifyClient/aiModerator exports in favor of the shared evaluation adapter.

### Patch Changes

- Updated dependencies [6fabbe2]
  - @platform-modules/ai@0.3.0

## 0.1.4

### Patch Changes

- Updated dependencies [04866bc]
  - @platform-modules/db@0.6.0

## 0.1.3

### Patch Changes

- Updated dependencies [f498d41]
  - @platform-modules/db@0.5.0

## 0.1.2

### Patch Changes

- Updated dependencies [1fd8651]
  - @platform-modules/db@0.4.0

## 0.1.1

### Patch Changes

- Updated dependencies [df32439]
  - @platform-modules/db@0.3.0

## 0.1.0

### Minor Changes

- 3a08f33: Add `listForModeration(db, query, actor)` — a cross-target, status-filtered, keyset-paginated moderation queue. `actor.canModerate` is required unconditionally (fail-closed even for published rows); default `status=['pending']`, default `order='newest'`. The shipped `list`/`count` remain target-scoped. Adds a `(status, created_at_ms, seq)` index (`commentsTableSql` — additive `CREATE INDEX IF NOT EXISTS`).

## 0.0.2

### Patch Changes

- Updated dependencies [f895518]
  - @platform-modules/db@0.2.0
