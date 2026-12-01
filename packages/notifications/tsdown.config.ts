import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: ['src/index.ts', 'src/email.ts', 'src/webpush.ts', 'src/inbox.ts'],
    neverBundle: ['@openprim/mail', '@openprim/util', '@openprim/db', 'drizzle-orm'],
  }),
)
