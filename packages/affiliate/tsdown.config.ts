import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/payouts.ts', 'src/programs.ts', 'src/conversions.ts', 'src/welcome.ts', 'src/schema.ts', 'src/fraud/index.ts', 'src/security/index.ts'],
    neverBundle: [
      'drizzle-orm',
      'react',
      '@platform-modules/db',
      '@platform-modules/util',
      '@platform-modules/ledger',
      '@platform-modules/billing',
    ],
  }),
)
