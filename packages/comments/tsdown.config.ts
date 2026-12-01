import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/moderation.ts', 'src/moderation-decision.ts'],
    neverBundle: ['@openprim/db', '@openprim/ai', 'drizzle-orm'],
  }),
)
