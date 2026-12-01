import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/morning/index.ts', 'src/morning/read.ts', 'src/issuers.ts', 'src/documents.ts'],
    neverBundle: ['@openprim/billing', '@openprim/db', '@openprim/util', '@openprim/tax', 'drizzle-orm'],
  }),
)
