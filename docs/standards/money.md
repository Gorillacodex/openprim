# Financial operations

Apply these rules to charges, refunds, payouts, settlement, and payment webhooks.

## M1. Claim, call the provider, then settle

Commit the operation claim before contacting the provider. Record the result and related outbox events in a separate transaction. Holding a transaction open during a remote call can move money even when the database rolls back.

## M2. Make claims atomic

Use a conditional update or a unique insert to let one worker claim the operation. An empty result means the worker must stop. Return any existing settled resolution and enforce a unique constraint on the resolution.

## M3. Reuse the provider idempotency key

Derive the key from the operation or source through the shared domain key builder. Preserve the key across retries so the provider can deduplicate the operation.

## M4. Recover using the original operation

Release a definitively failed claim and enqueue the same operation through the normal claim and settlement flow. Check for a settled result before retrying. If the provider succeeded but local settlement failed, settle with the recorded provider reference. For an unknown outcome, reconcile the original operation before attempting another movement of funds.

## M5. Claim webhooks atomically

Use one database statement to claim an unseen event or reclaim an expired, unprocessed claim. Mark it processed only after the handler succeeds. PostgreSQL can use an upsert with a conditional update. Other adapters must demonstrate equivalent single-winner behavior and expiry under concurrency.

## M6. Release webhook claims only before replay is unsafe

Release an unprocessed claim when redelivery cannot duplicate a side effect. Keep the claim when an effect may already have run. Use expiry with reconciliation or make effects idempotent by event ID. Guard release with the unprocessed predicate.

## M7. Use the shared money formatter

Pass amounts in minor units to the shared formatter with the currency. Use its currency precision and rounding rules.

## M8. Return typed domain errors

Report cap, stock, and eligibility failures explicitly. For example, map an over-refund to `REFUND_EXCEEDS_PAID` and HTTP 422. Settle funds only on the event authorized by the policy.

## Conformance

Preserve audited logic and its regression tests when moving code. Exercise concurrent claims, provider success followed by local failure, and repeated delivery across each side effect.
