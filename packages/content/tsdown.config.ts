import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/feed.ts', 'src/settings.ts', 'src/privacy.ts', 'src/migrate.ts', 'src/revisions.ts', 'src/taxonomy.ts', 'src/taxonomy.migrate.ts', 'src/search-sqlite.ts', 'src/schema.ts'],
    neverBundle: ['@openprim/db', 'drizzle-orm'],
  }),
)
