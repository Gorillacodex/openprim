import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/returns.ts', 'src/finance.ts', 'src/contract.ts'],
    neverBundle: ['@platform-modules/db', '@platform-modules/billing', '@platform-modules/ledger', '@platform-modules/tax', 'drizzle-orm'],
  }),
)
