import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/worker.ts'],
    neverBundle: [
      '@platform-modules/db',
      '@platform-modules/i18n-content',
      '@platform-modules/ai',
      '@platform-modules/jobs',
      'drizzle-orm',
    ],
  }),
)
