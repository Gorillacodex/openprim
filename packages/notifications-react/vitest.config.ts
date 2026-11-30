import { vitestConfig } from '@tooling/vitest-config'

export default vitestConfig.react({
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
  },
})
