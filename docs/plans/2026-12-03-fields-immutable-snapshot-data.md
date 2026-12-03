# Immutable Fields snapshot verification

1. Exercise the public version parser with hidden getters or executable properties, a sparse or custom array, and strings and arrays at and above their bounds. Confirm the rejected inputs return the existing structural error before any getter, method, or oversized string encoding runs.
2. Verify that an ordinary persisted JSON record still parses to the same definition, hash, timestamp, and revision. Run the existing Fields definition-version, public barrel, and real D1/PostgreSQL conformance tests with the integrated K3s candidate.
