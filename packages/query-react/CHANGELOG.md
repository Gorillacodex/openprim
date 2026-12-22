# @openprim/query-react

## 0.1.2

### Patch Changes

- Updated dependencies [56b13db]
- Updated dependencies [8567d13]
- Updated dependencies [987b8dd]
  - @openprim/util@0.3.0

## 0.1.1

### Patch Changes

- Updated dependencies [c4abba1]
- Updated dependencies [a92289a]
  - @openprim/util@0.2.0

## 0.1.0

- Initial npm release under the `@openprim` scope.

## Before the npm release

### 0.2.2

#### Patch Changes

- 0851a5c: Guard optimistic rollback by the stored cache snapshot so an older failed mutation cannot overwrite newer data. Remove exact optimistic queries whose initial snapshot was absent, and start configured error invalidation before host error feedback while retaining settled reconciliation and the existing options API.

### 0.2.1

#### Patch Changes

- Updated dependencies [d265c67]
  - `util` (0.6.0)

### 0.2.0

#### Minor Changes

- ef125bd: Add dependency-free bounded preparation scheduling and native browser policy/intent bindings. Extend query-react/prefetch to use client-scoped scheduling and actual query freshness instead of a module-lifetime attempted-key Set. Include explicit query tasks, cancellation/timeout outcomes and plain browser/React consumer coverage. Existing two-argument intent hooks remain callable; later intent now correctly retries failed or stale data preparation.

#### Patch Changes

- Updated dependencies [ef125bd]
  - `util` (0.5.0)

### 0.1.0

#### Minor Changes

- 6f031c3: Publish the instant-load primitives set and prove the shipped GitHub Packages artifacts resolve for adopters.

  `ui-primitives` ships the `/virtual` entrypoint for virtualized lists.

  `query-react` ships the `persist`, `prefetch`, `optimistic`, and `broadcast` subpaths used by instant-load adoption.

  `perf-react` ships the web-vitals beacon used by the install proof harness.
