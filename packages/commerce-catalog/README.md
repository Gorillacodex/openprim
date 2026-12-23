# Commerce catalog

More on the package page: [openprim.net/packages/commerce-catalog](https://openprim.net/packages/commerce-catalog)

Native product, variant, explicit currency pricing and public/admin read contracts. The root
module is headless; optional capabilities are separate public subpaths. Use the documented
schema/migrations and native write operations, not application-private copies of the engine.

## Bounded batch reads

`getProductsByIds(q, ids, { audience, vendorId?, now? })` is the bulk counterpart of the
existing single-product read. It accepts up to256 unique UUIDs, copies the explicit options
before asynchronous queries, preserves requested ID order and omits missing/hidden records.
It uses the original product, variant and price hydration in bounded batch queries. Public
visibility still applies even when a requested ID came from another query; malformed inputs
reject with the existing typed ProductValidationError instead of widening access.

The returned native Product/Variant/VariantPrice types retain bigint amounts and explicit
price modes. A public batch excludes unpublished products and archived variants. Market
and seller eligibility beyond generic catalog publication are separate owner capabilities,
including commerce-marketplace/catalog. The batch is a read operation, not a stock hold or
an immutable checkout price guarantee.
