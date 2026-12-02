# Native D1 Content backup restoration

Native restore preview verifies and reads the immutable backup under current restore authority. It authorizes the affected types, computes the canonical destination hash using the same values as callback restore, and contributes one read-only evidence batch. The host returns the manifest and destination hash after that batch succeeds.

Native apply repeats broad and keyed restore authority, verifies the full immutable manifest and typed payload, and rechecks the captured destination evidence. It uses the canonical entry columns and writes new immutable definition revisions, repins their current references, claims the scoped receipt, and commits the restore audit and outbox together. The D1 entry update uses one bound projection of the validated entry snapshots and verifies the complete affected-row count. Restored values preserve each column’s absent, null, and present semantics.

An exact replay verifies its receipt and current authority over the recorded type scope without performing restore writes or effects. Earlier restore receipts can derive the backup scope from the verified immutable backup and its destinations. Code-owned definitions are deploy-controlled. A stale destination, unavailable backup, authorization drift, provider bound, or failed later effect aborts the entire contribution.
