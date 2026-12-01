import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/worker.ts'],
    neverBundle: [
      '@openprim/db',
      '@openprim/i18n-content',
      '@openprim/ai',
      '@openprim/jobs',
      'drizzle-orm',
    ],
  }),
)
