import { vitestConfig } from '@tooling/vitest-config'

export default vitestConfig.realPg({
  test: {
    // Run test files serially to limit concurrent PGlite startups during the workspace gate.
    maxWorkers: 1,
    execArgv: ['--no-experimental-webstorage'],
    environmentOptions: {
      jsdom: { url: 'http://localhost/' },
    },
    hookTimeout: 300_000,
    testTimeout: 180_000,
  },
})
