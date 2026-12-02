# Content query and password verification

1. Compose the D1 authorization predicate from bound SQLite JSON relations for readable type policies and resolved status revisions. Compare a native D1 list and status counts with the PostgreSQL callback using a registry that exceeds D1's previous bind budget. Verify exact revisions, empty type restrictions, read capability, membership, private-read grants, deleted-row exclusion, and the existing request-bind rejection.
2. Use the existing lifecycle version helper for password writes. On real PostgreSQL, cover set and clear against a stored version ahead of the clock, and reject a later write using the pre-change version.
3. Run the Content package typecheck, tests, and build before qualifying the OpenPrim artifact pin.
