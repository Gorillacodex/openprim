# Commerce checkout

More on the package page: [openprim.net/packages/commerce-checkout](https://openprim.net/packages/commerce-checkout)

The root entrypoint retains the existing authenticated checkout, settlement and recovery
operations. The optional `@openprim/commerce-checkout/purchase` entrypoint composes
complete fixed-price physical purchases through the existing catalog, inventory commitments,
promotions, order finance, ledger accounts, affiliate, manual fulfillment and jobs owners.

## Complete physical purchases

Install the declared optional siblings and apply their owned migrations before
`pushPurchaseSchema`. Register the exported `purchaseDbSchema` with the database adapter.
`preparePurchase` takes an authenticated actor, item quantities, service selections and
optional promotion/credit request. Visitor attribution arrives separately from trusted
middleware. SQL-only customer and vendor adapters return real locked identities and service
configuration. The tax adapter supplies explicit applicable rate/collector evidence. No
client price, commission, paid flag or inferred country/provider establishes authority.
Test tax policies are fixtures, not international tax-compliance declarations.

Preparation commits one original, expiring promise with real stock and promotion holds,
original account principal and a financed order. Its immutable source snapshot is verified
before subsequent mutations. Replays retain original prices, owners and attribution after
catalog/configuration/cookie changes. Eligibility is checked before first commitment,
never used to abandon a genuine payment already in flight.

`claimPurchaseCharge` is single-winner. Submit its provider request outside the transaction;
never retry submission merely because the result is unknown. Preserve actual provider facts
and call `recordPurchaseOutcome` with the original verified identity, amount and currency.
Unknown outcomes retain stock, promotion and credit commitments. A ready purchase may
be cancelled by its buyer. A committed purchase may be cancelled only from definitive
provider evidence, or explicit account mode when no external tender exists.

Settlement consumes original funding and holds, creates actual manual shipments,
and records an existing jobs/outbox event atomically. Register `PURCHASE_CHANGED_EVENT`
with `purchaseChangedEventSchema` in the existing jobs registry. Its handler invokes
`reconcilePurchasePrograms` and the marketplace's separately owned seller reconciliation.
Provider adapters and job delivery remain host integrations, not fake payment or earning
implementations inside routes.

For checkout-attached refunds use `recordPurchaseRefundOutcome`; for manual delivery/pickup
commands use `advancePurchaseShipment`. These thin wrappers acquire shared customer and
purchase locks before calling the existing owner and publishing its real source event in
the same transaction. Do not take a raw order/refund/shipment lock first and then acquire
the customer's lock in an event callback. `queuePurchaseReconciliation` verifies actual
paid/refund/shipment evidence and reuses the original order step/outbox record on replay.

Buyer/admin views omit account targets and provider secrets. Seller shipment permissions
remain in fulfillment; a seller cannot read the buyer's complete purchase through this
entrypoint. Client secrets and provider redirects require an authenticated provider adapter
read; they are never stored in the public purchase view or event payload.

Program rewards use original configured budgets, receipt/signup promises and exact executed
finance refunds. Buyer-confirmed delivery or validated pickup is the configured withdrawal
proof, not a seller's delivery claim. Credit refunds restore principal, not another earning.
Money refunds do not implicitly restock physical quantities. The complete application must
still implement actual identity, provider, seller-account and event-consumer adapters and
pass runtime/browser acceptance.

### Recover a lost preparation response

`getBuyerPurchaseByOperation(q, actor, operationId)` on `/purchase` reads the original
buyer-scoped preparation without creating an order or contacting its provider. Keep the
original operation before requesting preparation. When its reply is lost, read using the
same authenticated buyer and operation instead of generating a replacement key. The result
is the existing validated PurchaseView, or null if that buyer has no matching source.
Administrator roles do not broaden this buyer-only read. Ready, committed and terminal
sources remain their actual states; reading one cannot authorize a second charge.
