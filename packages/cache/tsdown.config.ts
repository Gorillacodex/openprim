import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/health.ts', 'src/local.ts', 'src/memory.ts', 'src/kv.ts', 'src/redis.ts', 'src/shared.ts'],
    neverBundle: ['@openprim/util', '@openprim/util/health', '@cloudflare/workers-types', 'ioredis'],
  }),
)
