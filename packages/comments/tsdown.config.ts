import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/moderation.ts', 'src/moderation-decision.ts'],
    neverBundle: ['@platform-modules/db', '@platform-modules/ai', 'drizzle-orm'],
  }),
)
