import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: [
      'src/index.ts',
      'src/purchase.ts',
      'src/webhook/index.ts',
      'src/reconcile/index.ts',
      'src/testing/index.ts',
    ],
    neverBundle: [
      '@platform-modules/billing',
      '@platform-modules/affiliate',
      '@platform-modules/commerce-inventory',
      '@platform-modules/commerce-promotions',
      '@platform-modules/jobs',
      '@platform-modules/ledger',
      '@platform-modules/commerce-cart',
      '@platform-modules/commerce-catalog',
      '@platform-modules/commerce-fulfillment',
      '@platform-modules/commerce-orders',
      '@platform-modules/db',
      '@platform-modules/tax',
      '@platform-modules/tax/rates-table',
      'drizzle-orm',
      '@cloudflare/workers-types',
    ],
  }),
)
