import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/edge.ts', 'src/edge/cloudflare.ts', 'src/edge/memory.ts', 'src/health.ts', 'src/memory.ts', 'src/kv.ts', 'src/redis.ts', 'src/shared.ts'],
    neverBundle: ['@openprim/util', '@openprim/util/health', '@openprim/util/http-cache-headers', '@cloudflare/workers-types', 'ioredis'],
  }),
)
