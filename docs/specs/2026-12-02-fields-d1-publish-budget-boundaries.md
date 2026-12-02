# Bounded native D1 Fields publication writes

The native Fields publish planner combines uniform writes into bounded prepared statements. Insert immutable definition history before mutable definitions, preserve code-owned shadow writes, and apply value replacement, field revisions, and block document writes in dependency order. Use provider-safe bound JSON sets for row and key sequences and keep parent nodes before their descendants across chunks.

Retain the exact staged manifest, destination corpus and before-image checks in the publication claim. Each compact write asserts its exact affected-row count inside the same host-owned atomic batch. Keep the selected conflict policy, protected field rows and their parents, optimistic versions, journal state, linked revision identities and exact replay. Existing PostgreSQL publication retains its callback contract. All planning reads and prepared statements count toward the host's invocation ceiling.
