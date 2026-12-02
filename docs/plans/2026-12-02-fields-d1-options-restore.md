# Native D1 Options Page backup restore plan

1. Add a real D1 regression for a purged Options Page restored from a verified local backup, with nested current values and revision and autosave metadata. Exercise exact replay, stale destination, code ownership, hierarchy and late failure.
2. Reuse the callback parser, destination hash, value validation and historical dependency checks. Prepare the D1 mutations and exact read guards inside Fields and compose the host authority, audit and outbox in the same contribution.
3. Run the native restore and PostgreSQL lifecycle suites, package typecheck and build. Qualify the package exports and hand the verified artifact to the PrimCMS host.
