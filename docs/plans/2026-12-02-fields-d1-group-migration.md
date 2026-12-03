# Native D1 field-group migration plan

1. Specify the retained identity, duplicate-target and explicit-drop behavior that the existing callback left implicit. Add exact native tests for recursive mapping, stable row IDs, current document pins, immutable history, and replay.
2. Reuse the callback mapping, complete-tree validation, node encoding and document planning on D1. Guard staged ownership, foreign child cascades, code keys, stale rows and the scoped receipt. Exercise late failure and audited drops in native D1.
3. Recheck the PostgreSQL callback, Fields typecheck, registry and build. Qualify the package contribution before wiring its existing PrimCMS route.
