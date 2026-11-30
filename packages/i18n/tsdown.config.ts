import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: [
      'src/index.ts',
      'src/rtl.ts',
      'src/format.ts',
      'src/plural.ts',
      'src/routing.ts',
      'src/loader.ts',
      'src/pick.ts',
      'src/zod.ts',
    ],
    neverBundle: ['zod'],
  }),
)
