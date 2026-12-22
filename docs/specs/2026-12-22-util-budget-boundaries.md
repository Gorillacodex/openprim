# Budget of costly actions per request

`@openprim/util/budget` caps how many costly actions one request or job may make. The host names the resources and sets their limits; helpers charge the budget before they act.

## Why

A request that sends a mail, opens a connection or writes an object per item costs as much as its input is long. A mistake in a loop, or an unusually large input, turns one request into thousands of paid operations, and nothing in the code says how many were expected. A budget states the number next to the request and refuses the first use past it, before that use costs anything.

A meter like this must fail closed. In JavaScript a comparison with `undefined` or `NaN` is false, so a check written only as "refuse when the new count is over the limit" lets every use of an unknown resource through, and every use after a `NaN` amount. The names and amounts are therefore validated on every call.

## Contract

`createBudget({ scope?, limits })`:

- `limits` maps each resource name to a non-negative safe integer; anything else is a `RangeError`. 0 refuses every use. There is no "unlimited" value. The record's own enumerable keys are copied and frozen at creation, so later changes to the host's record do nothing. A `limits` that is not a record is a `TypeError`.
- The resource type is inferred from the keys of `limits`, so a misspelt resource does not compile. A helper can ask for `Budget<'mail'>` and accept any budget that has at least that resource; a budget that lacks a required resource does not compile.
- `scope` is an optional string that names what the budget belongs to; it is carried on the refusal and has no other effect.

`charge(resource, amount = 1)` counts the amount when all of it fits, and otherwise throws `BudgetExceededError` and counts nothing, so a smaller amount that still fits is accepted afterwards. An amount that is not a positive safe integer is a `RangeError`; 0 is refused too, because a caller with nothing to do has nothing to charge.

`used(resource)` and `remaining(resource)` read one count. `snapshot()` is a frozen plain object with the count of every resource, those not used included.

`run(resource, action, amount?)` charges, then calls the action and returns what it returned. It keeps the order right where an action is a single expression. It stays synchronous: it adds no promise to a synchronous action, and a refusal is thrown at once even when the action is async. A caller that starts several at the same time and wants refusals as rejections charges inside an `async` helper.

An action that fails stays charged. The meter cannot know whether a failed call was billed, and returning the use would let a failing action repeat without end. For the same reason a retry loop charges once per attempt.

## Errors

| Condition | Error |
| --- | --- |
| The amount does not fit | `BudgetExceededError`: `code` `BUDGET_EXCEEDED`, `resource`, `limit`, `used`, `requested`, `scope` |
| Unknown resource, in `charge`, `run`, `used` or `remaining` | `RangeError` |
| Amount or limit out of range or not a number | `RangeError` |
| `limits` not a record, `scope` not a string | `TypeError` |

Only a real refusal is a `BudgetExceededError`. A wrong name or amount is a programming mistake and must not be handled like a refusal. `isBudgetExceededError` is a structural guard, so an error from a copy bundled into another package is recognized. Names inherited from `Object.prototype`, such as `constructor` and `__proto__`, are unknown unless the limits declare them as own keys.

## Concurrency and lifetime

The check and the count happen in one synchronous step, so concurrent async work in one request cannot pass the limit between them, whether or not the earlier actions have finished.

One budget belongs to one request or job. Create it in the handler and pass it to the helpers that spend it. At module scope all requests would share one count that never resets, and after enough of them every use would be refused. The count lives in memory only: a retried request or job, or another process, starts its own. A retry therefore repeats the actions that were already done and is refused at the same place, so a host should not answer a refusal with a status that invites one.

## Difference from `@openprim/metering`

`@openprim/metering` records what each customer used in a database, with reservations, periods and entitlements that outlive a request. It answers "may this customer use more?". A budget answers "may this request do more?": it knows no customer, stores nothing and has no period.

## Not included

- Limits per day or any other period, and counts shared between processes. They need a shared store.
- Tracing and logging. The host logs `snapshot()` where and how it wants.
- A lint rule that finds uncharged actions. There is no generic raw call to flag; the host knows its own helpers.
