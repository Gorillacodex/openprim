import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/listings.ts', 'src/fulfillment.ts', 'src/settlement.ts', 'src/documents.ts', 'src/catalog.ts'],
    neverBundle: [
      '@openprim/commerce-catalog',
      '@openprim/commerce-fulfillment',
      '@openprim/commerce-inventory',
      '@openprim/commerce-orders',
      '@openprim/commerce-checkout',
      '@openprim/affiliate',
      '@openprim/ledger',
      '@openprim/billing',
      '@openprim/invoicing',
      '@openprim/tax',
      '@openprim/db',
      'drizzle-orm',
    ],
  }),
)
