import { fileURLToPath } from 'node:url'
import { vitestConfig } from '@tooling/vitest-config'

export default vitestConfig.react({
  test: {
    environment: 'jsdom',
    setupFiles: ['./vitest.setup.ts'],
    server: {
      deps: {
        external: ['@platform-modules/db', 'drizzle-orm'],
      },
    },
  },
  resolve: {
    alias: {
      '@platform-modules/commerce-reviews': fileURLToPath(new URL('../commerce-reviews/src/index.ts', import.meta.url)),
    },
  },
})
