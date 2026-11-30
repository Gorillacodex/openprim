import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.tsx', 'src/ownership.ts'],
    neverBundle: ['react', 'react-dom', '@platform-modules/commerce-cart'],
  }),
)