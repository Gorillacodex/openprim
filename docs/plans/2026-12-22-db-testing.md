# Query-count check verification

1. On PGlite, an operation with one query per row is refused at sizes 1 and 10 with counts 2 and 11 and the repeated statement; its set-based twin passes with both results. Seeding is not counted. At sizes 1 and 2 the repeated statement is still the one named, not an `IN` list whose text changed.
2. A detached counter is refused by both expectations. A maximum is inclusive. Invalid sizes, maximums, functions and counters are refused before anything runs.
3. An error thrown by the operation or the seeding is the same object, and the counter measures again afterwards. Parallel and nested measurements are refused, during seeding too, and the first keeps its own count.
4. No result, message or property holds a bound parameter value.
5. On D1 through Miniflare: the same per-row and set-based pair; a batch counts once and one batch per row is refused.
6. Every client factory passes the logger on, bounded Neon transactions included, and the transaction statements each driver reports match the README table. A Neon HTTP batch is reported once.
7. Break each guard in turn and confirm that a test fails.
8. Run the package's build, typecheck and tests.
