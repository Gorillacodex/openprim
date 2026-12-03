# Native D1 Options Page definition plan

1. Export native create and update builders from the Fields root and reuse the Options Page normalizer, hierarchy rules and definition writes. Preserve existing PostgreSQL callback signatures and receipts.
2. Check a real Miniflare D1 database for create, update and no-op revision counts, code collision and hierarchy checks, exact historical replay and conflicting receipts. Interleave concurrent hierarchy changes, authority revocation, receipt and revision drift, and late failure before commit.
3. Exercise existing PostgreSQL Options Page tests, package typing and package build. Mount the prepared contributions in the host after its session and registry fences are ready.
4. Exercise PostgreSQL receipt compatibility for a legacy patch hash and reject reuse of the same operation ID when omission and explicit clear differ.
