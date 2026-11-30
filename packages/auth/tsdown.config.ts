import { defineConfig } from 'tsdown'
import { tsdownBase } from '@tooling/tsdown-config'

export default defineConfig(
  tsdownBase({
    entry: [
      'src/index.ts',
      'src/api-keys/index.ts',
      'src/engine-custom/index.ts',
      'src/engine-better-auth.ts',
      'src/oidc-client.ts',
      'src/oidc-provider-better-auth.ts',
      'src/otp-email.ts',
      'src/oauth-provider/index.ts',
    ],
    neverBundle: [
      '@platform-modules/db',
      '@platform-modules/util',
      '@platform-modules/util/crypto',
      '@platform-modules/util/tokens',
      '@platform-modules/util/password',
      '@platform-modules/mail',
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
