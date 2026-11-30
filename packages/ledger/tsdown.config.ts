import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: [
      'src/index.ts',
      'src/vesting.ts',
      'src/lifetime.ts',
      'src/balance-after.ts',
      'src/accounts.ts',
    ],
  }),
)
