import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: [
      'src/index.ts',
      'src/api-keys/index.ts',
      'src/email-ownership.ts',
      'src/engine-custom/index.ts',
      'src/engine-better-auth.ts',
      'src/oidc-client.ts',
      'src/oidc-provider-better-auth.ts',
      'src/otp-email.ts',
      'src/oauth-provider/index.ts',
    ],
    neverBundle: [
      '@openprim/db',
      '@openprim/db/sqlite/d1',
      '@openprim/util',
      '@openprim/util/crypto',
      '@openprim/util/tokens',
      '@openprim/util/password',
      '@openprim/mail',
      'better-auth',
      '@better-auth/oauth-provider',
      'openid-client',
      'better-auth/adapters/drizzle',
      'better-auth/crypto',
      'better-auth/plugins',
      'drizzle-orm',
      'drizzle-orm/pg-core',
      'drizzle-orm/pglite',
      '@electric-sql/pglite',
    ],
  }),
)
