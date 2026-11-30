import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

// `@platform-modules/forms` is types-only at runtime for form imports;
// `@platform-modules/ui-primitives/radix` is the selected workspace UI engine leaf. `react`/`react-dom` are peers.
export default defineConfig(
  tsdownBase({
    entry: ['src/index.tsx'],
    neverBundle: [
      'react',
      'react-dom',
      '@platform-modules/forms',
      '@platform-modules/ui-primitives/radix',
    ],
  }),
)
