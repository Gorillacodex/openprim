---
"@openprim/util": minor
---

Add `@openprim/util/budget`: `createBudget({ scope, limits })` caps how many costly actions (database connections, storage writes, mails, outside calls) one request or job may make. `charge(resource, amount)` counts before the action or throws `BudgetExceededError` and counts nothing; `run` charges and then calls the action; `used`, `remaining` and `snapshot` read the counts. Resource names are inferred from the limits, and an unknown resource or an amount that is not a positive safe integer throws instead of passing. Counting is synchronous and in memory, so concurrent work in one request cannot pass the limit.
