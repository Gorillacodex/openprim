# Immutable Fields snapshot input

Public field, group, and version parsers accept bounded plain data. The common preflight inspects every own property before schema parsing. Reject accessors and non-enumerable data properties, symbol and forbidden keys, custom array prototypes, sparse arrays, and array properties other than the dense indices and intrinsic length. Preserve valid copied timestamps in the version envelope.

Check array length before enumerating indices and string or key length before UTF-8 encoding. Apply the existing depth, node, collection, and total byte limits through the entire graph. Use the existing structural definition-version error for rejected input.

Valid normalized JSON definitions retain their canonical bytes, hash, and immutable version type. Persisted PostgreSQL and D1 history uses the same public parser and stored version coordinates.
