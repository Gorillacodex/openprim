import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/payouts.ts', 'src/morning.ts', 'src/stripe.ts', 'src/subscriptions/index.ts'],
    neverBundle: [
      '@platform-modules/db',
      '@platform-modules/jobs',
      '@platform-modules/ledger',
      '@platform-modules/tax',
      'drizzle-orm',
      'stripe',
    ],
  }),
)
