import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/antispam.ts', 'src/store.ts'],
    neverBundle: ['@platform-modules/db', '@platform-modules/util', 'drizzle-orm'],
  }),
)
