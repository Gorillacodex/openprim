import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: [
      'src/index.ts',
      'src/edge.ts',
      'src/edge/cloudflare.ts',
      'src/edge/memory.ts',
      'src/health.ts',
      'src/local.ts',
      'src/memory.ts',
      'src/kv.ts',
      'src/redis.ts',
      'src/shared.ts',
      'src/snapshot.ts',
      'src/snapshot/durable-object.ts',
      'src/snapshot/memory.ts',
    ],
    neverBundle: ['@openprim/util', '@openprim/util/health', '@openprim/util/http-cache-headers', '@cloudflare/workers-types', 'ioredis'],
  }),
)