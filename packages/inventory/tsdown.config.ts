import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts'],
    neverBundle: ['@openprim/db', '@openprim/ledger', 'drizzle-orm'],
  }),
)
