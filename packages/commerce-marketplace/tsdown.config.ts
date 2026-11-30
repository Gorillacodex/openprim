import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/listings.ts', 'src/fulfillment.ts', 'src/settlement.ts', 'src/documents.ts', 'src/catalog.ts'],
    neverBundle: [
      '@platform-modules/commerce-catalog',
      '@platform-modules/commerce-fulfillment',
      '@platform-modules/commerce-inventory',
      '@platform-modules/commerce-orders',
      '@platform-modules/commerce-checkout',
      '@platform-modules/affiliate',
      '@platform-modules/ledger',
      '@platform-modules/billing',
      '@platform-modules/invoicing',
      '@platform-modules/tax',
      '@platform-modules/db',
      'drizzle-orm',
    ],
  }),
)
