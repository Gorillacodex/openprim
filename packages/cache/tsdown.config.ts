import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/health.ts', 'src/memory.ts', 'src/kv.ts', 'src/redis.ts'],
    neverBundle: ['@platform-modules/util', '@platform-modules/util/health', '@cloudflare/workers-types', 'ioredis'],
  }),
)
