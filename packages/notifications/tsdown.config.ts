import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/email.ts', 'src/webpush.ts', 'src/inbox.ts'],
    neverBundle: ['@platform-modules/mail', '@platform-modules/util', '@platform-modules/db', 'drizzle-orm'],
  }),
)
