import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig({
  ...tsdownBase({
    entry: [
      'src/index.ts',
      'src/rbac-triad.ts',
      'src/rbac-flat.ts',
      'src/isolation-fk.ts',
      'src/isolation-rls.ts',
    ],
    neverBundle: [
      '@platform-modules/db',
      'drizzle-orm',
      'drizzle-orm/pg-core',
      'drizzle-orm/pglite',
      '@electric-sql/pglite',
    ],
  }),
})
