import { fileURLToPath } from 'node:url'
import { vitestConfig } from '@tooling/vitest-config'

export default vitestConfig.react({
  test: {
    environment: 'jsdom',
    setupFiles: ['./vitest.setup.ts'],
    server: {
      deps: {
        external: ['@openprim/db', 'drizzle-orm'],
      },
    },
  },
  resolve: {
    alias: {
      '@openprim/commerce-reviews': fileURLToPath(new URL('../commerce-reviews/src/index.ts', import.meta.url)),
    },
  },
})
