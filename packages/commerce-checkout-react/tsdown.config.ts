import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.tsx', 'src/purchase.ts'],
    neverBundle: [
      'react',
      'react-dom',
      '@openprim/commerce-checkout',
      '@openprim/billing-react',
      '@openprim/commerce-orders-react',
      '@openprim/util',
    ],
  }),
)