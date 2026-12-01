import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/payouts.ts', 'src/morning.ts', 'src/stripe.ts', 'src/subscriptions/index.ts'],
    neverBundle: [
      '@openprim/db',
      '@openprim/jobs',
      '@openprim/ledger',
      '@openprim/tax',
      'drizzle-orm',
      'stripe',
    ],
  }),
)
