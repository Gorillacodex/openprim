# Commerce cart

More on the package page: [openprim.net/packages/commerce-cart](https://openprim.net/packages/commerce-cart)

The pure root entrypoint owns Cart, CartAction, cartReduce and groupByVendor. The existing
`/store-db` adapter persists native draft carts; `/testing` supplies the in-memory store.

## Authenticated owned carts

The opt-in `/ownership` entrypoint layers owner/scope selection, revision checks and original
operation replay over that reducer and store. Install the original store schema, then
pushOwnedCartSchema; compose ownedCartSchema in the host schema. No original migration is
replaced. Calls require a genuine platform PostgreSQL transaction.

The server supplies authenticated ownerRef, configured scopeKey and explicit currency.
An absent getOwnedCart returns null without creating data. A mutation captures CartAction,
operationId and expectedRevision before awaiting. Obtain prices and seller identity from
native catalog data; never forward browser prices as authoritative cart inputs.

First mutation expects revision zero. An identical operation retry applies nothing again
and returns the current cart, including later accepted edits. A changed request under that
key or a different stale revision throws OWNED_CART_CONFLICT. Preserve original keys across
network retries, and refresh on conflicts rather than overwriting another tab's changes.
Owner/scope locking serializes first creation, reads and writes.

Cart content, scope revision and operation marker commit atomically. Catch failures outside
the transaction callback; failed nested work cannot authorize partial commit. The original
empty cart has an empty-string currency while its scope keeps the configured currency.
Reading a draft does not promise current stock, price, seller eligibility or payment.
Checkout and reservations remain the separate owners of those facts.

## Optional owner cart adoption

`@openprim/commerce-cart/ownership/adoption` composes the existing owned-cart and
native draft reducer/store. Install the original cart and ownership schemas first, then
`pushCartAdoptionSchema`; use `cartAdoptionSchema` in the consuming database composition.
The base ownership schema does not include this optional transfer metadata.

Pass `adoptOwnedCart` an authentic transaction and both server-resolved scopes, the original
operation ID, and the source and target revisions the caller actually observed (0 for an
absent cart). The protected guest cookie and current authenticated user establish ownership;
request JSON must never choose an arbitrary source/target user or cart ID. Currency and
market scope must match, and source/target owners must differ.

The operation holds both original owner locks, merges quantities through the existing
reducer, preserves target prices/vendors on overlapping variants, clears the source and
advances each changed scope once. The source cart identity and operation history remain.
All writes and the original adoption marker are atomic; a failed marker cannot leave a
cleared guest or partially updated buyer cart.

Retry the same intent unchanged. It returns the current target without consuming later
guest edits or re-adding earlier quantities. Missing/empty sources are durable no-ops;
an old no-op cannot adopt items added later. A later adoption needs a new explicit operation
and freshly observed revisions. A concurrent stale mutation or adoption conflicts instead
of silently overwriting another tab. Handle native errors outside the transaction callback.

Draft prices are not payment authority. Checkout must still resolve the actual product,
seller, stock, price and tax from its existing authoritative modules. Adoption never calls
a provider, claims stock or modifies a placed order.
