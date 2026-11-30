import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/testing.ts', 'src/store-db/index.ts', 'src/ownership.ts', 'src/ownership/adoption.ts'],
    neverBundle: ['@platform-modules/db', 'drizzle-orm'],
  }),
)
