# Guarded session issuance on D1

The custom engine's audited password verification, timing sentinel, hash-upgrade compare-and-swap, and token signing stay in the shared sign-in path. The PostgreSQL storage operation retains its exact guarded `INSERT ... SELECT ... FOR SHARE` statement and continues to work inside a caller-owned transaction. See the Platform authentication boundary and security audit and OpenPrim's existing sign-in race conformance.

Existing SQLite D1 hosts need a storage compatibility repair. Select D1 issuance only for the native OpenPrim query and prepared-batch capability without a callback transaction. Perform the same guarded insert as one SQLite write using the canonical ISO expiry value. The atomic statement checks the verified identity, version, password hash, roles, and active state before it stores a session. An account change before issuance produces the same typed session-ended result and no session row. Neither error handling nor the credential algorithm depends on the chosen query dialect.

The package's existing transaction type contract and PostgreSQL refresh, reset, and activation semantics remain authoritative. This repair qualifies D1 session issuance and verification through the consuming application's existing D1 bridge. D1 support for callback-only operations requires separately qualified prepared batches.
