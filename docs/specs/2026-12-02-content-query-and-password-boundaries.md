# Content query and password boundaries

The authorized content predicate applies the same resolved type and status revisions, type-specific status restrictions, visibility grants, and live-row restriction in SQLite and PostgreSQL. The host supplies the resolved registry and principal. An empty readable scope denies all rows. Counts, page queries, and host projections can embed the predicate before aggregation or pagination.

A native D1 prepared statement uses bound data for the resolved registry. Type policy and status revisions each use one binding regardless of registry cardinality. A type with an omitted status list uses the resolved status registry. An explicit empty list matches no status. Request filters still count against the native statement's existing bind budget.

An accepted password set or clear advances the content entry's optimistic version strictly past the previous version, including when the system clock is equal to or behind it. Exact authorized replays retain the existing replay contract. Credential hashing, storage, proofs, authorization, and receipt contents retain their existing boundaries.
