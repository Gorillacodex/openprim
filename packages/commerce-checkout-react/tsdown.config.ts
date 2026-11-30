import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.tsx', 'src/purchase.ts'],
    neverBundle: [
      'react',
      'react-dom',
      '@platform-modules/commerce-checkout',
      '@platform-modules/billing-react',
      '@platform-modules/commerce-orders-react',
      '@platform-modules/util',
    ],
  }),
)