import { vitestConfig } from '@tooling/vitest-config'

export default vitestConfig.react({
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
    projects: [
      { extends: true, test: { name: 'ltr' } },
      {
        extends: true,
        test: {
          name: 'rtl',
          include: ['src/**/*.test.tsx'],
          setupFiles: ['./src/rtl-test-setup.tsx'],
        },
      },
    ],
  },
})
