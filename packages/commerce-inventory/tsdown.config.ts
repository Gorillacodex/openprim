import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/ownership.ts', 'src/commitments.ts'],
    neverBundle: ['@platform-modules/db', 'drizzle-orm'],
  }),
)
