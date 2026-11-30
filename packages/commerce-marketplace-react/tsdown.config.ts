import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.tsx', 'src/settlement.ts'],
    neverBundle: [
      'react',
      'react-dom',
      '@platform-modules/commerce-marketplace',
      '@platform-modules/commerce-catalog',
      '@platform-modules/commerce-orders',
      '@platform-modules/commerce-orders-react',
      '@platform-modules/commerce-catalog-react',
      '@platform-modules/ledger',
    ],
  }),
)
