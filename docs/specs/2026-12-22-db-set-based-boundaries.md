# Set-based queries

`@openprim/db/set-based` reads or writes a whole set of keys or rows with one statement. It builds conditions and multi-row writes for Drizzle on Postgres. It owns no table, no transaction and no retry.

## Why

A query per item costs a round trip per item. The usual alternatives have their own traps: `in ($1, ..., $n)` is a different statement for every size, a multi-row insert fails past the bind parameter limit, an empty list can turn a filter into "everything", and drivers disagree on how an array is bound and how written rows are counted.

## Conditions

- `anyOf(column, values, type = 'text')` is `column = any($1::type[])`.
- `tuplesIn(columns, valueLists, types?)` is `(a, b) in (select * from unnest($1::type[], $2::type[]))`, for two or more columns. Tuple *i* is made of value *i* of each list. Lists of different lengths are refused, because `unnest` would fill the shorter one with nulls.
- An empty set is `false`: it matches nothing. Its arguments are validated all the same.
- Each list is one bound parameter, so the statement text does not depend on the size of the set.
- The parameter is the text of a Postgres array with every element quoted, not a JavaScript array. postgres-js declares an array as the type of its first element, which Postgres refuses to cast for booleans, bigints and dates.
- The element type is written into the statement, so it comes from a closed list: `text`, `uuid`, `smallint`, `integer`, `bigint`, `numeric`, `boolean`, `date`, `timestamp`, `timestamptz`. A type that does not fit the column is a Postgres error; an enum column has to be cast to text.
- Values are strings, bigints, booleans, finite numbers and valid dates. A whole number outside the safe integer range is refused, because it has already lost digits and could name another row. A `Date` is sent in UTC, as Drizzle's date and timestamp columns do.

## Writes

`insertMany(tx, table, rows, { maxParams? })` and `upsertMany(tx, table, rows, { target, set, targetWhere?, setWhere?, maxParams? })` resolve to the number of rows written. For an upsert that is rows inserted plus rows updated, without those `setWhere` skipped.

- **Atomicity.** The statements of one call are atomic only inside a transaction the caller opened. On a plain handle each commits by itself, and a failure leaves the earlier ones in place. The module opens no transaction of its own: the caller usually has more to put in it, and Neon HTTP has none.
- **Limit.** A statement carries at most `maxParams` parameters, 1 to 65535 (the protocol counts them in 16 bits). They are counted on the compiled statement, which includes a conflict clause and values written as SQL. A statement over the limit is built again with fewer rows.
- **Default.** 32767, which every supported driver can send. PGlite reads the count as a signed number: over 32767 it writes nothing, reports no error and leaves the session unusable. postgres-js refuses 65534 or more.
- **Refusal first.** Every statement is built before the first is sent, so a row that cannot fit alone is refused before anything is written.
- **Default functions.** Drizzle calls a column's `$defaultFn` whenever it compiles a statement, so it runs at least twice per row: to count and to send. Only the last value is stored.
- **Set.** `set` is a list of column keys taken from the incoming row, or a Drizzle update set. A listed column that a row leaves out becomes the column's default. The handle's column casing applies.
- **Duplicates.** Two rows with one conflict target are refused before anything is sent, wherever they are in the list. Postgres notices them only within one statement; across two, the later row would win. `targetWhere` is not evaluated, so two rows with one target are refused even when a partial index would hold only one of them; the caller writes them in separate calls. Targets are compared as the values the driver is given. Nulls, defaults, SQL and binary values are left to Postgres, and so are values that only the database finds equal (`1` and `1.0`, case-insensitive text). Across two statements those are not detected.

### Rows written

| Driver | Reported as |
| --- | --- |
| node-postgres, Neon serverless, Neon HTTP, PGlite | `rowCount` |
| postgres-js | `count` on the result array |

A result with neither rejects with `unknown-row-count` instead of counting as 0. Inside a transaction that rejection rolls the write back.

## Errors

`SetBasedError` has `code: 'set-based'` and a `reason`. Its message names positions and columns, never a value. `isSetBasedError` is a structural guard. Errors from Drizzle, the driver and Postgres pass through unchanged.

| reason | Meaning |
| --- | --- |
| `invalid-input` | A value, type, row list, target, set or `maxParams` outside the contract |
| `duplicate-target` | Two rows of one upsert have the same conflict target |
| `row-too-large` | One row alone binds more than `maxParams` parameters |
| `unknown-row-count` | The driver did not say how many rows were written. The only reason raised after a statement was sent: outside a transaction, rows may have been written |

## Limits

- Postgres only. SQLite and D1 are not supported: D1 allows [100 bound parameters per query](https://developers.cloudflare.com/d1/platform/limits/), which a multi-row write reaches after a few rows, and SQLite has no array type for the conditions. The types refuse a D1 handle.
- Drizzle itself runs out of stack when it compiles a statement with well over 65535 parameters. Rows with several parameters in a value written as SQL can reach that before the count is known. It throws before anything is sent; a lower `maxParams` avoids it.
