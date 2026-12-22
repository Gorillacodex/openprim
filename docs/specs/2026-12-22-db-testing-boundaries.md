# Query-count checks for tests

`@openprim/db/testing` lets a test state that an operation sends the same number of queries whatever the number of rows, or no more than a fixed number. It has no dependency on a test runner and uses no Node API.

## Why

An operation that sends one query per row returns correct results, so ordinary tests pass and the cost only shows with real data. Its query count is exact and repeatable, unlike a timing, so a test can compare it at two sizes.

## Counting

The counter implements Drizzle's `Logger`. Drizzle calls the logger at the point where it hands a statement to the driver, in every driver this package supports, and passes it on to the sessions it opens for transactions. Replacing the logger on an existing handle does not reach those sessions, and wrapping the handle would have to follow every builder, relational query and transaction. So the logger is given when the client is built, and every client factory accepts `logger`.

- Counted: each statement handed to the driver, once, also when it then fails.
- Transaction control is counted only where Drizzle sends it. `BEGIN`, `COMMIT` and `ROLLBACK` count on node-postgres and Neon serverless, and not on PGlite and postgres-js, whose drivers send them. Savepoints count on all but postgres-js. `SET TRANSACTION` counts on PGlite and postgres-js, where Drizzle sends it for a transaction that has options. The counts are not normalized: that would need parsing SQL text, and a comparison of two sizes on one driver is not affected.
- A batch is one round trip and counts as one query. Drizzle does not log a batch, so the D1 client and the Neon HTTP client report it: one `logQuery` call before sending, the statements joined in order by `;` and a newline, then their parameters in the same order. A batch that grows with the rows passes; one batch per row does not. `batch` on a Drizzle handle the host built itself is not counted.
- Not counted: anything sent around Drizzle, such as the driver client or a D1 binding used directly.
- All statements of the attached clients count while a measurement is open, whoever sent them. Telling callers apart needs asynchronous context tracking, which is not available in every runtime. The work must await what it sends.

## Contract

`createQueryCounter()` returns a counter to pass as `logger`. It records only while a measurement is open.

`countQueries(counter, work)` resolves to `{ result, queries, statements }`. Zero is a valid answer.

`expectQueriesIndependentOf(counter, { sizes?, seed, run })` calls `seed(size)` and then `run()` at the first size, then at the second. `sizes` is two positive whole numbers, the smaller first; the default is 1 and 10. Zero is refused as a size, because a set-based operation often skips its second query when there are no rows. The host's `seed` leaves exactly `size` rows; its queries are not counted. It resolves to both measurements with their sizes, so a test can check that each run saw its rows.

`expectQueryBudget(counter, max, work)` resolves to the measurement. `max` is a positive whole number chosen by the host.

Measurements on one counter do not overlap. A counter is held for a whole check, seeding included; a second measurement is refused before its work runs, and the first is not disturbed. The counter is released when the check settles, also after a failure.

## Errors

`QueryCountError` has `code: 'query-count'`, a `reason`, `counts` (one per measured run) and `statement`. `isQueryCountError` is a structural guard.

| Condition | reason |
| --- | --- |
| Invalid sizes, maximum, functions or counter, before anything runs | `invalid-input` |
| The counter is already measuring | `overlap` |
| An expectation measured no queries at all: the counter is not attached | `no-queries` |
| The two sizes sent different numbers of queries | `size-dependent` |
| More queries than `max` | `over-budget` |

`size-dependent` names both counts and the statement whose count changed most; of equals, the one sent most often. `over-budget` names the statement sent most often. An error thrown by `seed`, `run` or `work` rejects unchanged.

## Privacy

The counter ignores the parameters Drizzle passes to a logger, so no result, message or property of this module holds a bound value. Values written into the SQL text are part of the text. Errors from Drizzle itself list their parameters and are passed through as they are.

## Not included

A lint rule, a test-runner matcher, timing checks, and counts per transaction.
