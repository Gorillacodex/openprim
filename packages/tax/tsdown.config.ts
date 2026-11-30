import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

// Keep public subpath filenames stable; tax intentionally has no bare root entrypoint.
export default defineConfig({
  ...tsdownBase({ entry: ['src/rates-table/index.ts', 'src/line-pricing.ts'] }),
  entry: { 'rates-table/index': 'src/rates-table/index.ts', 'line-pricing': 'src/line-pricing.ts' },
})
