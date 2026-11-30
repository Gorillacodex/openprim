# @platform-modules/billing-react

## 0.0.8

### Patch Changes

- 97205fb: Keep provider initialization and confirmation promise failures visible, redacted and owned without changing native payment intent or successful result behavior.
- Updated dependencies [be0fc6b]
- Updated dependencies [ac9a443]
- Updated dependencies [4dc87dd]
  - @platform-modules/billing@0.6.0

## 0.0.7

### Patch Changes

- Updated dependencies [6193146]
  - @platform-modules/billing@0.5.0

## 0.0.6

### Patch Changes

- Updated dependencies [2e832cc]
  - @platform-modules/billing@0.4.0

## 0.0.5

### Patch Changes

- Updated dependencies [af6da2b]
  - @platform-modules/billing@0.3.0

## 0.0.4

### Patch Changes

- Updated dependencies [34cfeef]
  - @platform-modules/billing@0.2.0

## 0.0.3

### Patch Changes

- 801cad3: Modernize package-facing compatibility for the Node 26 toolchain. Better Auth 1.7 requires the exported account schema to add `issuer`, enforce `(issuer, accountId)` uniqueness, and add JWKS metadata columns (`expiresAt`, `alg`, `crv`); existing Better Auth engine databases must apply the corresponding schema migration. React-facing packages now use React 19 element types, locale persistence remains usable when browser storage is unavailable, and the rich-text editor uses the Tiptap 3 editor and `setContent` APIs.
- Updated dependencies [1fd8651]
  - @platform-modules/billing@0.1.2

## 0.0.2

### Patch Changes

- Updated dependencies [560a46a]
  - @platform-modules/billing@0.1.0

## 0.0.1

### Patch Changes

- Updated dependencies [b4ea296]
- Updated dependencies [2626769]
  - @platform-modules/billing@1.0.0
