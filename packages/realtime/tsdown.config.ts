import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/client.ts', 'src/server.ts'],
    neverBundle: ['@cloudflare/workers-types'],
  }),
)
