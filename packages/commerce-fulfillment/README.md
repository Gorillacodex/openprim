# Commerce fulfillment

More on the package page: [openprim.net/packages/commerce-fulfillment](https://openprim.net/packages/commerce-fulfillment)

## Configured shipping and manual delivery

`@openprim/commerce-fulfillment/shipping` exports `quoteShipping` for explicit service selections. Supply server-owned per-seller services, the already-discounted qualifying subtotal, destination and currency. No default country, currency or pickup method is inferred. Quotes carry priceMode; computing shipping tax remains the configured tax composition.

`@openprim/commerce-fulfillment/manual` exports the owned schema/migration plus `createManualShipment`, `getManualShipment`, `advanceManualShipment` and `issuePickupProof`. Register the module schema after the existing order/fulfillment schemas. Mutations require an authentic db transaction callback. The creator is an authorized paid-order composition, not a raw seller destination editor. Repeated identical operations recover their original state; a changed operation key payload fails.

Delivery goes through dispatch, reported delivery and actual buyer confirmation. Pickup requires a buyer-issued expiring one-use proof. Reported delivery alone does not release seller money. An approved settlement policy consumes the confirmed facts. A cancelled shipment does not implicitly refund money or release stock.

Seller-facing routes consume `commerce-marketplace/fulfillment` wrappers, which derive seller identity and do not use a buyer or forged administrator role to access another seller's parcel. Authentication, CSRF and provider bindings remain host-owned. No proof digest or original request is exposed in the public shipment view.
