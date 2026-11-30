import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.tsx', 'src/store.ts'],
    neverBundle: ['react', 'react-dom', '@platform-modules/i18n', 'zustand'],
  }),
)
