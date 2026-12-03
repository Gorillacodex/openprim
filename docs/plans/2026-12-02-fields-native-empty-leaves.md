# Fields native import of empty leaves

1. Reproduce rejection of an exported recursive optional text leaf carrying null. Prove both native D1 and real PostgreSQL reject required text nulls, malformed concrete values, and malformed structures with no staging rows for the rejected section.
2. Preserve canonical empty leaves using the existing recursive validator with the behavior scoped to native entity and Options Page value import. Run the Fields tests and type/build checks.
3. Pin a tarball packed from the tested package commit. Rerun the linked recursive browser transfer on D1 and PostgreSQL, including D1 staging invisibility and the 50-query invocation limit.
4. Exercise a complete backed purge and restore with an unset optional text leaf inside a repeater on both adapters. Apply the same current-value validation during restore and purge preflight.
