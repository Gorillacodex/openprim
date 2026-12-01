import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: [
      'src/index.ts',
      'src/digital.ts',
      'src/voucher.ts',
      'src/physical.ts',
      'src/testing.ts',
      'src/shipping.ts',
      'src/manual.ts',
    ],
    neverBundle: [
      '@openprim/db',
      '@openprim/util',
      '@openprim/commerce-orders',
      'drizzle-orm',
    ],
  }),
)
