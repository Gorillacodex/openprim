# @platform-modules/commerce-marketplace-react

## 0.2.2

### Patch Changes

- Updated dependencies [24d17e0]
  - @platform-modules/commerce-marketplace@0.4.0

## 0.2.1

### Patch Changes

- Updated dependencies [f014ef8]
- Updated dependencies [7caf0a0]
- Updated dependencies [cd36b8b]
  - @platform-modules/commerce-marketplace@0.3.0
  - @platform-modules/commerce-catalog@0.3.0
  - @platform-modules/commerce-catalog-react@0.1.1
  - @platform-modules/commerce-orders@0.3.2

## 0.2.0

### Minor Changes

- e307434: Add owner-isolated seller workspace bindings for original native balances, shipping and reviewed payout requests.

### Patch Changes

- Updated dependencies [5cfc433]
- Updated dependencies [5f09180]
- Updated dependencies [7e1eb26]
- Updated dependencies [cee623c]
- Updated dependencies [7617971]
- Updated dependencies [1b6a9c5]
- Updated dependencies [684b8b9]
- Updated dependencies [a917cb1]
  - @platform-modules/commerce-orders@0.3.0
  - @platform-modules/commerce-orders-react@0.1.0
  - @platform-modules/commerce-marketplace@0.2.0

## 0.1.4

### Patch Changes

- d5e833c: Add a seller-owned atomic listing capability composing catalog variants and existing inventory. Validate ownership on each resource, preserve SKU identity, reject stock edits below buyer commitments and contain failures within authentic database transactions. Update dependent wire fixtures for explicit variant status.
- Updated dependencies [889bb72]
- Updated dependencies [d5e833c]
- Updated dependencies [d5e833c]
  - @platform-modules/commerce-orders@0.2.0
  - @platform-modules/commerce-catalog@0.2.0
  - @platform-modules/commerce-catalog-react@0.1.0
  - @platform-modules/commerce-marketplace@0.1.0
  - @platform-modules/commerce-orders-react@0.0.2

## 0.1.3

### Patch Changes

- @platform-modules/commerce-catalog@0.1.3
  - @platform-modules/commerce-marketplace@0.0.4
  - @platform-modules/commerce-orders@0.1.5

## 0.1.2

### Patch Changes

- Updated dependencies [1fd8651]
- Updated dependencies [801cad3]
  - @platform-modules/commerce-marketplace@0.0.3
  - @platform-modules/commerce-orders@0.1.4
  - @platform-modules/commerce-catalog@0.1.2

## 0.1.1

### Patch Changes

- @platform-modules/commerce-catalog@0.1.1
- @platform-modules/commerce-marketplace@0.0.2
- @platform-modules/commerce-orders@0.1.3

## 0.1.0

### Minor Changes

- eb95d25: Initial release of `@platform-modules/commerce-marketplace-react`: headless React vendor-dashboard adapter over the `commerce-marketplace` core. Exports `MarketplaceProvider`, `useVendorProfile`, `useVendorOrders`, `useApplyAsVendor` (call-time optimistic + last-write-wins + reset-orphan), `useCreateVendorProduct`, `useUpdateVendorProduct`, revive helpers, and typed error guards. IDOR-clean client seam — `vendorId` derivation is host-endpoint responsibility, never a client param.
