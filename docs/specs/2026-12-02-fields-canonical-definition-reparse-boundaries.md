# Canonical field definition reparse

The normalized result of a Field definition, Field group, or immutable version can be passed back through its canonical parser. Omitted settings and wrapper properties are absent on the resulting plain data objects. Existing canonical hashes and persisted JSON continue to represent omitted settings identically. Input bounds, accessor rejection, explicit undefined rejection, and cycle detection still apply to the original input graph.

Map center coordinates and repeater pagination size are required when their enclosing settings are present. Normalize and freeze the nested settings, field wrappers, and group data during validation.
