# Set-based queries verification

1. On PGlite, with the statements logged: `anyOf` for 1 and for 1000 values is the same statement with one parameter; an empty set matches nothing, alone and inside `or` and `not`; quotes, backslashes, commas, braces, blanks, `NULL` and line breaks match only themselves; each element type finds its row, including a bigint past the safe integer range and a `Date` in `timestamptz`, `timestamp` and `date` columns. Missing, non-finite, unsafe and invalid values and unlisted types are refused, also for an empty set.
2. `tuplesIn` matches whole tuples and not every combination, takes a type per column, matches nothing for no tuples and refuses lists that do not line up.
3. `insertMany` and `upsertMany` send one statement for 1 row and for 1000 and none for an empty list. 22,000 rows of three columns are written in three statements. With a small `maxParams`, check the parameters of each statement, with omitted columns, default functions, values written as SQL and a conflict clause. A row that cannot fit is refused with nothing sent.
4. A failing later chunk leaves nothing inside a transaction and leaves the earlier chunks without one.
5. `upsertMany` updates only the listed columns, follows `casing`, takes an explicit update set and a partial unique index, and counts only rows it wrote. Duplicate targets are refused across statements, without a value in the message; different targets that look alike as text are not.
6. Run the real node-postgres, postgres-js, Neon serverless and Neon HTTP clients against an in-process PGlite: rows written, `anyOf` with bigint, text, boolean, timestamptz and numeric values, and an insert that fills one statement to the default limit; in and out of a transaction where the client has one.
7. A type test accepts the handles of all five Postgres adapters, their transactions and the native Drizzle handles, and refuses D1.
8. Run the `@openprim/db` build, typecheck and tests.
