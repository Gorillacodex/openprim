# Budget verification

1. Charge to the limit and past it: the refusal carries `code`, `resource`, `limit`, `used`, `requested` and `scope`, and counts nothing, so a smaller amount still fits. A limit of 0 refuses the first use. Counts stay exact at the largest safe integer.
2. Fail closed: a misspelt, empty, inherited (`constructor`, `__proto__`, `toString`) or non-string resource throws from `charge`, `used` and `remaining`; the amounts 0, -1, 1.5, `NaN`, both infinities, 2^53, a string, `null` and a bigint throw and count nothing; the same kinds of limit throw at creation. None of these is a `BudgetExceededError`. An own key named `__proto__` is metered like any other.
3. Isolation: changing the host's record afterwards changes no limit, two budgets share no count, and a snapshot is frozen and does not follow later charges.
4. Types, checked by `tsc`: the resource parameter is the union of the keys, and a `Budget` is assignable only where all its required resources exist.
5. `run`: charges before the action, does not call it when refused, returns sync and async results, and leaves a thrown or rejected action charged.
6. Concurrency: ten tasks start together with a limit of 3 and their actions are held open; exactly three start and seven are refused while those three are pending, with `charge` and with `run`.
7. The guard accepts an error from another copy of the module and rejects look-alikes with a wrong or missing field.
8. Run the build, typecheck and tests of `@openprim/util`. No workerd test: the module is plain arithmetic with no runtime API.
