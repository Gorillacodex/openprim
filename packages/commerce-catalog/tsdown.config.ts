import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/i18n.ts', 'src/variants.ts'],
    neverBundle: [
      '@platform-modules/db',
      '@platform-modules/i18n-content',
      '@platform-modules/i18n-translator',
      'drizzle-orm',
    ],
  }),
)
