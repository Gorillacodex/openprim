# Commerce cart React bindings

More on the package page: [openprim.net/packages/commerce-cart-react](https://openprim.net/packages/commerce-cart-react)

## Original-revision owned carts

The optional `/ownership` entrypoint accepts the host's authenticated OwnedCartScope and
an OwnedCartBrowserClient. It performs no mount I/O and no optimistic quantity or subtotal
changes. Supply initialData:null only for an actually verified absent cart; omit the seed
when an explicit first refresh is required. Native backend metadata stays server-only.

A mutation takes an explicit operationId and native CartAction. The binding captures the
current expectedRevision once. A lost/invalid response preserves that exact request; first
refresh authoritative state, then call retry. A newer read never changes the original
pending revision or action. A second command cannot replace an unresolved operation.

Map only a verified server OWNED_CART_CONFLICT or the documented definitive quote refusal
(status409 APP_CONFLICT) into OWNED_CART_BINDING_CONFLICT. Network, timeout, malformed body
and unknown server failures are ambiguous. Do not label them conflicts to discard an intent.
A known refusal clears the pending request but still requires refresh before a new command.

Changing scope remounts isolated state. Changing client requires an explicit new read and
invalidates old results before child layout work, while retaining the same scope's unknown
pending intent. Stable methods and copied returned/displayed values prevent callers from
mutating retry state. All wire errors are typed and redacted; this is display consistency,
not authentication, price authority or a committed purchase snapshot.
