import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  // Match the two-core CI budget rather than deriving browser workers from the host.
  workers: 2,
  // Match browser specs and leave `.test.ts` files to Vitest.
  testMatch: '**/*.spec.ts',
  projects: [
    { testIgnore: '**/popovers.spec.ts' },
    // The same pages and tests on both libraries, in the three browser engines.
    ...['react', 'preact'].flatMap((library) =>
      (['chromium', 'firefox', 'webkit'] as const).map((browserName) => ({
        name: `${library}-${browserName}`,
        testMatch: '**/popovers.spec.ts',
        metadata: { library },
        use: { browserName },
      })),
    ),
  ],
  use: {
    baseURL: 'http://127.0.0.1:4329',
  },
  webServer: {
    command: 'pnpm exec astro preview --host 127.0.0.1 --port 4329',
    url: 'http://127.0.0.1:4329',
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
