import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.tsx'],
    neverBundle: [
      'react',
      'react-dom',
      '@stripe/stripe-js',
      '@stripe/react-stripe-js',
      '@openprim/billing',
    ],
  }),
)