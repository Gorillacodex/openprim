# Tax modules

More on the package page: [openprim.net/packages/tax](https://openprim.net/packages/tax)

## Configured discounted line pricing

`@openprim/tax/line-pricing` exports `priceTaxedLines`, explicit evidence/input/output
types and the structural `isTaxPricingError` guard. Each input supplies currency, entered
unit price, quantity, inclusive/exclusive mode, actual line discount and a selected rate
with jurisdiction/rule reference. There is no country, rate or exemption default.

The operation uses the existing VAT rounding primitives and at most two quantity groups
for an uneven minor-unit discount. It preserves original unit-net rounding, returns charged
net/tax, net discount, total and real gross savings, and never expands a billion-quantity
line into unit objects. All input/output and aggregate amounts are bounded bigint minor
units. A line can represent a product or a separately identified delivery service; the
caller keeps those categories distinct in the order snapshot.

A discount is not a store-credit payment. Tax selection, actual legal date, exemption,
marketplace liability and cross-border support remain the responsibility of the configured
market/provider integration. The pure function's evidence identifies that selection but
does not verify a country's current requirements. Persist its result and source references
on the authoritative checkout/order rather than repricing an already paid transaction.
