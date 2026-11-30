import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/morning/index.ts', 'src/morning/read.ts', 'src/issuers.ts', 'src/documents.ts'],
    neverBundle: ['@platform-modules/billing', '@platform-modules/db', '@platform-modules/util', '@platform-modules/tax', 'drizzle-orm'],
  }),
)
