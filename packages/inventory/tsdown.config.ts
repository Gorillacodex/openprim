import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts'],
    neverBundle: ['@platform-modules/db', '@platform-modules/ledger', 'drizzle-orm'],
  }),
)
