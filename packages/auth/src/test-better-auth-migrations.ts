// Existing engine fixture DDL, shared by the real OIDC integration fixture.
export const betterAuthBaseTestMigrations: readonly string[] = [
  `
  CREATE TABLE platform_accounts (
    id text PRIMARY KEY,
    email varchar(255) NOT NULL UNIQUE,
    name varchar(255),
    "emailVerified" boolean DEFAULT false,
    avatar_url text,
    created_at timestamptz,
    updated_at timestamptz
  )
`,
  `
  CREATE TABLE session (
    id text PRIMARY KEY,
    token text NOT NULL UNIQUE,
    "userId" text NOT NULL,
    "expiresAt" timestamptz NOT NULL,
    "createdAt" timestamptz NOT NULL,
    "updatedAt" timestamptz NOT NULL,
    "ipAddress" text,
    "userAgent" text
  )
`,
  `
  CREATE TABLE account (
    id text PRIMARY KEY,
    "userId" text NOT NULL,
    "accountId" text NOT NULL,
    "providerId" text NOT NULL,
    "accessToken" text,
    "refreshToken" text,
    "idToken" text,
    "expiresAt" timestamptz,
    password text,
    "createdAt" timestamptz NOT NULL,
    "updatedAt" timestamptz NOT NULL,
    "accessTokenExpiresAt" timestamptz,
    "refreshTokenExpiresAt" timestamptz,
    scope text
  )
`,
  `
  CREATE TABLE verification (
    id text PRIMARY KEY,
    identifier text NOT NULL,
    value text NOT NULL,
    "expiresAt" timestamptz NOT NULL,
    "createdAt" timestamptz,
    "updatedAt" timestamptz
  )
`,
  `
  CREATE TABLE jwks (
    id text PRIMARY KEY,
    "publicKey" text NOT NULL,
    "privateKey" text NOT NULL,
    "createdAt" timestamptz NOT NULL,
    "expiresAt" timestamptz,
    alg text,
    crv text
  )
`,
]
