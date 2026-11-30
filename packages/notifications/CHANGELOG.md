# @platform-modules/notifications

## 0.1.11

### Patch Changes

- Updated dependencies [44d1826]
  - @platform-modules/db@0.8.0

## 0.1.10

### Patch Changes

- Updated dependencies [0f39d07]
- Updated dependencies [9dd4758]
  - @platform-modules/db@0.7.0

## 0.1.9

### Patch Changes

- Updated dependencies [d265c67]
  - @platform-modules/util@0.6.0
  - @platform-modules/db@0.6.1

## 0.1.8

### Patch Changes

- Updated dependencies [04866bc]
  - @platform-modules/db@0.6.0

## 0.1.7

### Patch Changes

- Updated dependencies [ef125bd]
  - @platform-modules/util@0.5.0
  - @platform-modules/db@0.5.1

## 0.1.6

### Patch Changes

- Updated dependencies [a437c52]
  - @platform-modules/mail@0.2.0

## 0.1.5

### Patch Changes

- Updated dependencies [f498d41]
  - @platform-modules/db@0.5.0

## 0.1.4

### Patch Changes

- Updated dependencies [fd62ea1]
- Updated dependencies [1fd8651]
- Updated dependencies [801cad3]
  - @platform-modules/util@0.4.0
  - @platform-modules/db@0.4.0
  - @platform-modules/mail@0.1.1

## 0.1.3

### Patch Changes

- Updated dependencies [df32439]
  - @platform-modules/db@0.3.0

## 0.1.2

### Patch Changes

- Updated dependencies [a708afa]
  - @platform-modules/util@0.3.0
  - @platform-modules/db@0.2.2

## 0.1.1

### Patch Changes

- Updated dependencies [7d474ec]
  - @platform-modules/util@0.2.0
  - @platform-modules/db@0.2.1

## 0.1.0

### Minor Changes

- f145c36: New `./inbox` subpath — persisted per-user notification records exposed as a delivery `ChannelAdapter` over the shipped `notify()` pipeline (no second send path). `createDbNotificationStore` (`list`/`unreadCount`/`markRead`, collation-safe `(createdAtMs, seq)` keyset), `notificationsTableSql` DDL, `createInboxChannel`. IDOR floor: every read user-scoped, `markRead` cross-user is a silent no-op. DoS floor: clamped list limit + capped markRead ids. Info-disclosure floor: channel `send` returns a generic error, swallowing the raw db error.

### Patch Changes

- Updated dependencies [f895518]
- Updated dependencies [c80eaad]
- Updated dependencies [324de71]
  - @platform-modules/db@0.2.0
  - @platform-modules/util@0.1.0

## 0.0.2

### Patch Changes

- Updated dependencies [0170476]
  - @platform-modules/mail@0.1.0

## 0.0.1

### Patch Changes

- d72b1ba: Initial publish — first versioned release.
- Updated dependencies [d72b1ba]
  - @platform-modules/db@0.0.1
  - @platform-modules/mail@0.0.1
  - @platform-modules/util@0.0.1
