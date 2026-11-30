import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig({
  ...tsdownBase({ entry: ['src/taxability.ts'] }),
  outDir: 'dist',
  clean: false,
})
