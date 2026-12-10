# Native D1 current block document write boundary

The fields package owns the current block document. Retain the validated document brand, registry version, serialized body, immutable definition pins, exact current version, per-entity write authorization, parent revision linkage, and operation receipts used by the callback command.

Add prepareSetBlockDocumentD1 to the existing fields root API. It accepts the same validated document, registry, context, and mutation options except the callback transaction identity. The D1 builder receives only execute and prepare. It performs authorized reads and returns inactive statements plus the predicted CurrentBlockDocument. The host runs the single native batch and may consume the prediction after commit.

Require a trusted host preparation callback to reprove current authority, definition and reusable resolution evidence, and the linked parent content revision in the batch. Package guards reprove observed current-document bytes and operation receipt absence before writes. Store the canonical document and scoped receipt together. Exact authorized replay reconstructs the original result from the same validated input and recorded version, proves the unchanged receipt in the batch, and produces no effects. A changed operation identity conflicts.

Match D1's bound-value limit. Reject an oversized operation or missing required guard before returning any contribution. Keep Postgres callback identity and behavior.

Block validation uses the host's optional `FieldsContext.mediaMetadata` resolver for media references in pinned field groups, including nested values. A reference requires trusted metadata and must satisfy the field's existing MIME, byte size, and dimension constraints. Hosts may omit the resolver for documents without non-null media values. Hosts that prepare native D1 writes supply metadata through their guarded reader when a media reference affects validation.

PostgreSQL Block definition changes use the same prospective template graph and pinned document validation as native D1. Preview checks the candidate against the current graph and immutable definitions, including the code blocks the host passes as `codeBlocks`; a template that nests an unpersisted code block needs them at preview as well as at apply. Apply repeats validation inside the definition transaction using the candidate registry before recording the receipt. A template with unavailable media or other invalid values cannot become current.
