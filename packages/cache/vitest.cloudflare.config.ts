import { cloudflareTest } from '@cloudflare/vitest-pool-workers'
import { defineConfig } from 'vitest/config'

// The *.cf.test.ts files run inside workerd, with Durable Objects on both kinds of storage.
export default defineConfig({
  plugins: [
    cloudflareTest({
      main: './tests/fixtures/snapshot-worker.ts',
      miniflare: {
        compatibilityDate: '2026-08-19',
        compatibilityFlags: ['nodejs_compat'],
        durableObjects: {
          SQLITE: { className: 'SqliteSnapshotObject', useSQLite: true },
          KEY_VALUE: { className: 'KeyValueSnapshotObject', useSQLite: false },
        },
      },
    }),
  ],
  test: {
    include: ['src/**/*.cf.test.ts'],
  },
})
