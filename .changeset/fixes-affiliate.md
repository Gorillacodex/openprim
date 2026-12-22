---
"@openprim/affiliate": minor
---

Payouts are never given back while it is unknown whether the money was sent.

- `sweepStuckPayouts(db, minutes, executor?)` returns `{ reclaimed, unresolved }`. Look the unresolved payouts up at the provider and answer with `resolveStuckPayout`. `not_sent` is accepted a day after the payout started.
- Your executor has to throw when the outcome is unknown, and return `ok: false` only if no money moved.
- `settlePayout` checks the enrollment and the balance again and can return `PAYOUT_INACTIVE_ENROLLMENT` or `PAYOUT_FUNDS_CHANGED`. `cancelPayout` gives up a payout that was not sent.
- `releaseUnsentPayout` frees a reviewed payout that never reached the provider, a day after it was sent off. If it turns out later that it was paid, the reference is stored and `PAYOUT_SENT_AFTER_RELEASE` is thrown.
- A refund during a payout is taken off the restored balance.
