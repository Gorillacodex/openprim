import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  // Match the CI budget, which leaves three of four cores to the gate, rather than deriving browser workers from the host.
  workers: 3,
  // Match browser specs and leave `.test.ts` files to Vitest.
  testMatch: '**/*.spec.ts',
  projects: [
    { testIgnore: '**/popovers.spec.ts' },
    // The same pages and tests on both libraries, in the three browser engines.
    // The slowest engine comes first, so that no worker is alone at the end.
    ...(['firefox', 'webkit', 'chromium'] as const).flatMap((browserName) =>
      ['react', 'preact'].map((library) => ({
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
