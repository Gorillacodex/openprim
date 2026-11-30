import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig({
  ...tsdownBase({
    entry: ['src/paypal/index.ts'],
    neverBundle: [
      '@platform-modules/db',
      '@platform-modules/jobs',
      '@platform-modules/ledger',
      '@platform-modules/tax',
    ],
  }),
  outDir: 'dist/paypal',
  clean: false,
})
