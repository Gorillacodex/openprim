# @openprim/cache

## 0.2.0

### Minor Changes

- 9ca8a02: Add `@openprim/cache/shared`: `createSharedCache({ backend, lock })` with `getOrRefresh(key, loader, { freshSeconds, staleSeconds, lockTtlMs, waitMs })`, a read-through cache in which all server instances share one refresh of a key. A stale value is returned at once while one instance refreshes it in the background (`background` takes `ctx.waitUntil` on Workers). With nothing to serve, one instance loads and the others wait up to `waitMs` for its value, then load by themselves. If the lock or the backend fails, the call loads instead and `onFailure` receives the error. The lock is a new port, `RefreshLock`, with `createRedisRefreshLock` in `@openprim/cache/redis` and `createMemoryRefreshLock` in `@openprim/cache/memory`. `createCache` and `CacheBackend` are unchanged.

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

### 0.2.5

#### Patch Changes

- Updated dependencies [d265c67]
  - `util` (0.6.0)

### 0.2.4

#### Patch Changes

- Updated dependencies [ef125bd]
  - `util` (0.5.0)

### 0.2.3

#### Patch Changes

- 801cad3: Preserve adopter compatibility while validating the modernization against newer peer majors: Google GenAI 1/2, Cloudflare Workers types 4/5, ioredis 5/6, Postmark 4/5, and web-vitals 4-6. The implementation remains compatible with both the previous supported peer line and the newly tested line instead of forcing an unnecessary breaking peer floor.
- Updated dependencies [fd62ea1]
  - `util` (0.4.0)

### 0.2.2

#### Patch Changes

- Updated dependencies [a708afa]
  - `util` (0.3.0)

### 0.2.1

#### Patch Changes

- Updated dependencies [7d474ec]
  - `util` (0.2.0)

### 0.2.0

#### Minor Changes

- f895518: Add per-module health probes (Wave-2 CMS capability extensions): `db/health` and `cache/health`, each a `healthCheck` factory returning a `HealthCheck` (from `util/health`). `db` runs a `SELECT 1` round-trip + latency over any `Querier`; `cache` runs a set→get→del probe-key over any `CacheBackend` with a short TTL so a failed cleanup self-expires. Both NEVER throw (availability floor → `status:'down'`) and scrub a failure `detail` to a generic string (info-disclosure floor — the raw driver/backend error, which may carry a DSN/credentials, is never surfaced). `/health` is a subpath so the type-only `db` root stays import-light. mail/jobs/uploads deliberately ship no probe (no module-ownable no-op seam) — the host composes those inline against the same public `HealthCheck` interface.

#### Patch Changes

- Updated dependencies [c80eaad]
- Updated dependencies [324de71]
  - `util` (0.1.0)

### 0.1.0

#### Minor Changes

- 8e142b4: add cache (keyed value cache: get/set/del/getOrSet single-flight + memory/kv/redis backends)
