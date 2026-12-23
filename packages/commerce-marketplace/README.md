# Commerce marketplace

More on the package page: [openprim.net/packages/commerce-marketplace](https://openprim.net/packages/commerce-marketplace)

## Seller configuration and original settlement sources

The optional `@openprim/commerce-marketplace/settlement` entrypoint provides
`applySeller`, owner/admin profile reads, `configureSellerShipping`, `configureSellerTerms`,
`reviewSeller` and `createMarketplaceVendorReader`. Install the owning marketplace schema
and run `pushMarketplaceSettlementSchema` through the host migration process. The reader
returns real locked vendor configuration for `commerce-checkout/purchase`; it is not a
caller-supplied approval flag or another shipping/tax calculator.

Authenticated user identity determines the seller. Raw actor.vendorId, ownership fields,
approval, fees and payout settings in browser input cannot select another vendor or change
administrative terms. Pending sellers can configure native shipping services and a real
origin address. Actual administrators version currency-specific hold/withdrawal rules and
fees, then review complete applications. New terms affect future purchases only; replays
return their original version or audit result without rolling the current pointer backward.
Suspension freezes linked seller cash accounts atomically; a failed audit write rolls both
changes back. Existing genuine obligations can still reconcile through their account owner.

Checkout's `readPurchaseSettlementSource` supplies the original seller owner/policy IDs,
exact financed vendor allocations, executed cumulative refunds and that seller's actual
buyer confirmation. A delivered report is not authorization to withdraw. Sources without
an original policy retain null rather than adopting today's terms retroactively. This
service reader must remain behind authenticated internal orchestration, not a public route.

These profile/source operations do not themselves create earnings or send payouts. The
separate earning/destination/payout portion of this same capability is tracked by the
marketplace program. No affiliate enrollment or private seller balance is fabricated.

### Original earnings and verified destinations

The optional settlement entrypoint exposes `reconcileMarketplaceEarnings`. Its service caller supplies the actual checkout composition and purchase ID, not a proposed seller amount. The module reads original financed seller components, immutable terms, actual paid receipt and buyer-confirmation proof. It credits and reverses the existing cash account with original per-item amounts; current fees never reprice history. Refunds after spending use the native carried-debt mechanism. A suspended seller's genuine late obligation is recorded into a frozen account, not discarded or silently unfrozen.

`getSellerBalances`, `listSellerEarnings` and `matureSellerAccount` derive ownership from the authenticated user. Balance values come directly from the existing account module; account status and native payout readiness control spending. No purpose/currency alias makes referral credit or another seller's funds available. Old sources missing a captured terms version must be explicitly resolved, not assigned today's policy.

Provider integration calls `recordVerifiedSellerDestination` only after obtaining actual owner/currency verification. The returned routing ID is not a bank credential. New versions change future selection only. Owner requests use `requestSellerPayout` and cancellation; real admin/service operators use `sendSellerPayout` and `reconcileSellerPayout`. Native reviewed payout operations own reservation, submission, uncertain outcomes and restoration. A repeated or unknown submission never triggers another provider call. Read-only provider reconciliation must establish the original transfer identity before settling it.

Before submission, a mandatory account-locked source check compares credited seller items with actual committed refund totals and original native credits. An unapplied refund blocks sending even while the older balance appears sufficient. The check does not acquire upstream purchase/customer locks and cannot be replaced with an app-supplied pass callback. A later refund remains a genuine obligation handled through the same original-credit engine.

Register seller reconciliation as an actual handler of the existing purchase-changed event, with durable retries independent of the referral handler. Direct source/event exceptions are errors, not skipped payouts or empty success responses. A completed profile page or a native transfer fixture alone is not a live-provider or deployed marketplace acceptance.

## Actual-source invoice documents

`@openprim/commerce-marketplace/documents` composes issuer connections and original
purchase/refund documents without moving invoice claims, credentials or VAT algorithms into
a route. Configure an explicit marketplace key and per-currency legal issuer policy. Seller
connections are scoped to the vendor owned by the authenticated user; platform connections
require a real administrator. Credential verification/encryption stays in invoicing.

Use `prepareMarketplacePurchase` for invoice-mandatory checkout. It calls the ordinary
purchase owner and freezes invoice issuer, language, buyer party and exact finance source in
that same transaction. Missing issuer/party or an unrepresentable original tax amount rolls
back the stock/promotion/credit/order claims. Later configuration, credential selection or
buyer profile changes do not rewrite the original promise. A paid purchase created outside
this wrapper cannot be retroactively assigned a current invoice plan.

On actual paid events call `prepareMarketplaceSaleDocuments`; on an executed finance refund
call `prepareMarketplaceRefundDocuments` with its real purchase/refund identities. Invoice
gross is the buyer's original merchandise/service value, not the seller's net payout. Cash
and store credit remain distinct payment evidence. The generic invoice owner enforces
original credit-note principal. A refund tax delta that cannot be represented exactly is a
typed operational failure, never a made-up zero-tax line or a reason to deny a genuine refund.

Issue/reconcile through the administrator/service wrappers outside any enclosing SQL
transaction. They verify original source and then delegate to the existing issuer-bound
protocol. Unknown provider responses retain their claim. Reconciliation uses the original
provider's read-only adapter; no implicit create retry or credential rotation is performed.
The host's existing outbox worker registers these functions separately from reward/seller
handlers and retains unresolved document failures for operator attention.

Buyer, original seller and administrator reads filter visibility in SQL. Returned document
views omit private party details, generic owner namespaces, request hashes and credentials.
Use the exported combined schema, public prerequisite migrations and bounded typed APIs;
no app-private ledger, invoice queue, VAT engine or provider retry loop is needed.

Native tests use explicitly synthetic configured EUR/de policies and a receipt-backed test
provider. They prove source/owner/replay mechanics, not legal compliance or live provider
coverage. Production issuer responsibility, taxes and provider credentials must be supplied
and verified for the actual configured market.

## Public seller-aware catalog

`@openprim/commerce-marketplace/catalog` exposes `listPublicMarketplaceProducts`
and `getPublicMarketplaceProduct`. Pass explicit currency and price mode; browsing never
infers locale, tax treatment or a current-market default. Queries include only approved
sellers, publicly available products and active variants with that exact price. The returned
native Product shape includes only matching prices; seller data contains ID/name, never
owner identity, fee rates or balances. Stock availability remains an actual checkout check.

List calls require a bounded limit and use an optional UUID cursor in ascending product-ID
order. Carry the same filters across pages. Optional query text is a literal case-insensitive
title substring, not a wildcard/SQL expression. Hidden and absent product IDs are equally null.
The operation reuses native catalog batch hydration rather than duplicating a catalog engine.
A listing snapshot is not permission to charge: the existing purchase operation still locks
and validates its actual seller/catalog/price/stock source before authorizing payment.

### Original seller-payout review

The existing `/settlement` entrypoint exposes `getSellerPayoutForReview(q, actor, payoutId)`
and `listSellerPayoutsForReview(q, actor, {limit, cursor?, vendorId?, state?})`. These require
an explicitly authenticated administrator actor and reuse the original verified payout
projection. The normal seller-owned getters are unchanged and do not broaden for an admin.
The list filters before pagination; it neither reserves funds nor calls a payout provider.

`sendSellerPayout` optionally accepts the existing `ReviewedPayoutPreflight` callback last.
The callback is captured before awaiting and runs after the original seller/source check,
inside the native ready-state claim. A host can recheck current account/recipient policy
without moving funds itself. Throwing aborts that claim before any external submission.
Default behavior and later read-only reconciliation remain unchanged.
