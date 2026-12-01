import { reactivateUser } from './reactivation.js'
import { and, count, eq, gt, isNotNull, like, not, sql } from 'drizzle-orm'

/** Rows a RETURNING statement gave, across drivers (node-postgres, Neon and PGlite answer { rows }; postgres-js an array). */
const rowCount = (result: unknown): number =>
  Array.isArray(result) ? result.length : ((result as { rows?: unknown[] } | null)?.rows?.length ?? 0)
import type { PostgresTransaction, Querier, TransactionalDatabase } from '@openprim/db'
import { generateOpaqueToken, hashToken } from '@openprim/util/tokens'
import type {
  AuthEngine,
  Principal,
  RefreshResult,
  SignInCredentials,
  SignInResult,
  UserAdminEngine,
} from '../index.js'
import { InvalidSessionError, RateLimitedError, UserNotFoundError } from '../index.js'
import { buildVerificationSentinel, hashPassword, SCHEME, shouldUpgradeHash, verifyPassword, type PepperBinding } from './password.js'
import { rotateRefreshToken, SESSION_TTL_MS, bumpSessionVersion } from './refresh.js'
import {
  issueServiceToken,
  listServiceTokensForUser,
  resolveServiceToken,
  revokeServiceToken,
  revokeServiceTokensForUser,
} from './service-token.js'
import { authUsers, customAuthSchema, serviceTokens, userSessions, authUsersCreationSql, userSessionsCreationSql, authUsersStatusMigrationSql, serviceTokensCreationSql } from './schema.js'
import {
  ACCESS_TOKEN_TTL_SECS,
  REFRESH_TOKEN_TTL_SECS,
  signSession,
  verifySession,
} from './session.js'

export type RateLimitScope = 'auth.login' | 'auth.refresh'

export type RateLimitHook = (
  scope: RateLimitScope,
  subjectKey: string,
) => Promise<{ allowed: boolean }>

/**
 * Host-supplied password hashing, the same shape as neogika's `PasswordHashingPort`. `verify`
 * reports whether the stored hash should be replaced (`rehashNeeded`), for example after a cost
 * or pepper change; the engine then re-hashes through `hash`.
 */
export type PasswordHasher = {
  hash(password: string): Promise<string>
  verify(password: string, stored: string): Promise<{ ok: boolean; rehashNeeded: boolean }>
}

export type CustomEngineConfig<S extends Record<string, unknown> = typeof customAuthSchema> = {
  db: TransactionalDatabase<S> | PostgresTransaction<S>
  schema?: S
  jwtSecrets: string[]
  /** Required unless `passwordHasher` is set; unused when it is. */
  pepper?: PepperBinding
  /**
   * When set, every password hash and verify goes through it (sign-up, sign-in, password change,
   * rehash) and the built-in PBKDF2 + pepper scheme is not used.
   */
  passwordHasher?: PasswordHasher
  accessCookieName?: string
  refreshCookieName?: string
  rateLimit?: RateLimitHook
}

export class InvalidEngineConfigError extends Error {
  override readonly name = 'InvalidEngineConfigError'

  constructor(message: string, readonly field: 'jwtSecrets' | 'pepper') {
    super(message)
  }
}

export type UserSessionState = {
  sessionVersion: number
  roles: string[]
  status: 'active' | 'disabled'
}

function parseRoles(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as string[]) : ['user']
  } catch {
    return ['user']
  }
}

function toPrincipal(userId: string, sessionId: string, roles: string[]): Principal {
  return { userId, sessionId, roles }
}

export async function lookupUserSessionState<S extends Record<string, unknown>>(
  db: Querier<S>,
  userId: string,
  usersTable: typeof authUsers = authUsers,
): Promise<UserSessionState | null> {
  const [row] = await db
    .select({
      sessionVersion: usersTable.sessionVersion,
      roles: usersTable.roles,
      status: usersTable.status,
    })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1)
  if (!row) return null
  return {
    sessionVersion: row.sessionVersion,
    roles: parseRoles(row.roles),
    status: row.status === 'disabled' ? 'disabled' : 'active',
  }
}

async function assertUserExists<S extends Record<string, unknown>>(
  db: Querier<S>,
  usersTable: typeof authUsers,
  userId: string,
): Promise<void> {
  const [row] = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1)
  if (!row) {
    throw new UserNotFoundError(`user not found: ${userId}`, userId)
  }
}

type Passwords = {
  hash(password: string): Promise<string>
  verify(password: string, stored: string): Promise<{ ok: boolean; rehashNeeded: boolean }>
  /** Spends one verify's worth of work on the unknown/disabled-account branch; result ignored. */
  dummyVerify(password: string): Promise<void>
}

/**
 * The dummy hash of each port, built once per port (not per engine) from a fresh random value that is stored nowhere. A host
 * that builds an engine per request over one port then spends one verify on an unknown address from its second request on,
 * exactly what a wrong password on a real account costs; a per-engine dummy cost a hash more on every engine's first.
 */
const dummies = new WeakMap<PasswordHasher, Promise<string>>()

function createPasswords(port: PasswordHasher | undefined, pepper: PepperBinding | undefined): Passwords {
  if (port) {
    const getDummy = (): Promise<string> => {
      let dummy = dummies.get(port)
      if (dummy === undefined) {
        dummy = port.hash(generateOpaqueToken()).catch((error: unknown) => {
          dummies.delete(port)
          throw error
        })
        dummies.set(port, dummy)
      }
      return dummy
    }
    return {
      hash: (password) => port.hash(password),
      verify: (password, stored) => port.verify(password, stored),
      async dummyVerify(password) {
        await port.verify(password, await getDummy())
      },
    }
  }
  const binding = pepper!
  return {
    hash: (password) => hashPassword(password, binding),
    async verify(password, stored) {
      const ok = await verifyPassword(password, stored, binding)
      return { ok, rehashNeeded: ok && shouldUpgradeHash(stored, binding.currentVersion) }
    },
    async dummyVerify(password) {
      await verifyPassword(password, buildVerificationSentinel(binding.currentVersion), binding)
    },
  }
}

export function createCustomEngine<S extends Record<string, unknown> = typeof customAuthSchema>(
  config: CustomEngineConfig<S>,
): AuthEngine & UserAdminEngine {
  const tables = {
    authUsers: (config.schema?.authUsers as typeof authUsers | undefined) ?? authUsers,
    userSessions: (config.schema?.userSessions as typeof userSessions | undefined) ?? userSessions,
    serviceTokens: (config.schema?.serviceTokens as typeof serviceTokens | undefined) ?? serviceTokens,
  }

  // Fail-closed construction: an empty HMAC key must never sign, and a missing current-pepper
  // secret would short-circuit the sentinel verify (re-opening the enumeration timing oracle).
  if (config.jwtSecrets.length === 0 || config.jwtSecrets.some((s) => s.length === 0)) {
    throw new InvalidEngineConfigError(
      'createCustomEngine: jwtSecrets must contain at least one non-empty secret',
      'jwtSecrets',
    )
  }
  const pepper = config.pepper
  if (!config.passwordHasher && !(pepper && pepper.secrets[pepper.currentVersion])) {
    throw new InvalidEngineConfigError(
      `createCustomEngine: pepper secret missing for currentVersion "${config.pepper?.currentVersion}"`,
      'pepper',
    )
  }

  const jwtSecrets = config.jwtSecrets
  const passwords = createPasswords(config.passwordHasher, config.pepper)

  return {
    async signIn(credentials: SignInCredentials): Promise<SignInResult> {
      if (config.rateLimit) {
        const rl = await config.rateLimit('auth.login', credentials.email.toLowerCase())
        if (!rl.allowed) {
          const err = new RateLimitedError('rate limited', 'auth.login') as RateLimitedError
          throw err
        }
      }

      const [user] = await config.db
        .select()
        .from(tables.authUsers)
        .where(eq(tables.authUsers.email, credentials.email.toLowerCase()))
        .limit(1)

      if (!user?.passwordHash || user.status === 'disabled') {
        // Constant-time guard: run the full KDF even for unknown/disabled email so response
        // latency is indistinguishable from a wrong-password attempt on a real account.
        // Without this, the fast no-KDF path leaks which emails are registered admins.
        // The sentinel is built from the canonical ITERATIONS, so its cost can never drift from
        // the real-account verify path (iteration-parity is the property that closes the oracle).
        // With a passwordHasher the dummy is the port's own hash of a random value, so it is in the
        // port's format and costs exactly one real verify.
        await passwords.dummyVerify(credentials.password)
        throw new InvalidSessionError('invalid credentials', 'bad_credentials')
      }

      const { ok, rehashNeeded } = await passwords.verify(credentials.password, user.passwordHash)
      if (!ok) throw new InvalidSessionError('invalid credentials', 'bad_credentials')

      // Lazy pepper upgrade: re-hash under currentVersion so old versions can eventually be
      // removed from secrets. CAS on the WHERE clause prevents clobbering a concurrent
      // setPassword (if the hash changed between our read and this write, no-op is correct).
      // Must not deny an authenticated login — DB hiccup is best-effort.
      let checkedHash = user.passwordHash
      try {
        if (rehashNeeded) {
          const upgradedHash = await passwords.hash(credentials.password)
          const [upgraded] = await config.db
            .update(tables.authUsers)
            .set({ passwordHash: upgradedHash })
            .where(
              and(
                eq(tables.authUsers.id, user.id),
                eq(tables.authUsers.passwordHash, user.passwordHash),
              ),
            )
            .returning({ id: tables.authUsers.id })
          if (upgraded) checkedHash = upgradedHash
        }
      } catch {
        // transient failure benign — auth already succeeded; next login retries the upgrade
      }

      const sessionId = crypto.randomUUID()
      const refreshToken = generateOpaqueToken()
      const refreshTokenHash = await hashToken(refreshToken)
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS)
      const roles = parseRoles(user.roles)

      // One statement: the session is written only while the user is still the one whose password was just checked (same
      // session version, same password hash, not disabled). A reset, a sign-out everywhere, a role change or a disable that
      // commits between the check and this insert wins, and the sign-in fails. FOR SHARE locks the user's row: a change
      // that is writing the row but has not committed makes the insert wait, and the insert then re-reads the committed row
      // (READ COMMITTED), so a change committing DURING the insert wins too. A foreign key check alone would not wait for an
      // ordinary update, and a statement snapshot would still see the old version. A change that ends sessions writes the
      // user's row before it sweeps them, so a sign-in that got the lock first has its session swept.
      const s = tables.userSessions
      const u = tables.authUsers
      const column = (c: { name: string }) => sql.identifier(c.name)
      const written = await config.db.execute(sql`
        insert into ${s} (${column(s.id)}, ${column(s.userId)}, ${column(s.refreshTokenHash)}, ${column(s.expiresAt)}, ${column(s.status)})
        select ${sessionId}, ${u.id}, ${refreshTokenHash}, ${expiresAt.toISOString()}::timestamptz, 'active'
        from ${u}
        where ${u.id} = ${user.id} and ${u.sessionVersion} = ${user.sessionVersion}
          and ${u.passwordHash} = ${checkedHash} and ${u.status} <> 'disabled'
        for share
        returning ${column(s.id)}`)
      if (rowCount(written) === 0) throw new InvalidSessionError('the session ended during sign-in', 'session_ended')

      const accessToken = await signSession(
        {
          sub: user.id,
          sid: sessionId,
          sv: user.sessionVersion,
        },
        jwtSecrets[0]!,
        ACCESS_TOKEN_TTL_SECS,
      )

      return {
        principal: toPrincipal(user.id, sessionId, roles),
        accessToken,
        refreshToken,
      }
    },

    async signOut(sessionId: string): Promise<void> {
      await config.db
        .update(tables.userSessions)
        .set({ status: 'revoked' })
        .where(eq(tables.userSessions.id, sessionId))
    },

    async verifySession(token: string): Promise<Principal | null> {
      const claims = await verifySession(token, jwtSecrets)
      if (!claims) return null

      const [row] = await config.db
        .select({
          sessionVersion: tables.authUsers.sessionVersion,
          roles: tables.authUsers.roles,
          userStatus: tables.authUsers.status,
          sessionStatus: tables.userSessions.status,
        })
        .from(tables.userSessions)
        .innerJoin(tables.authUsers, eq(tables.userSessions.userId, tables.authUsers.id))
        .where(
          and(
            eq(tables.userSessions.id, claims.sid),
            eq(tables.authUsers.id, claims.sub),
            gt(tables.userSessions.expiresAt, new Date()),
          ),
        )
        .limit(1)

      if (!row) return null
      if (
        claims.sv < row.sessionVersion ||
        row.userStatus !== 'active' ||
        row.sessionStatus !== 'active'
      ) {
        return null
      }

      return toPrincipal(claims.sub, claims.sid, parseRoles(row.roles))
    },

    async refresh(refreshToken: string): Promise<RefreshResult | null> {
      if (config.rateLimit) {
        // subjectKey = hash prefix, never raw token bytes — the limiter store is not trusted
        // with a partial live credential.
        const rl = await config.rateLimit('auth.refresh', (await hashToken(refreshToken)).slice(0, 16))
        if (!rl.allowed) {
          const err = new RateLimitedError('rate limited', 'auth.refresh') as RateLimitedError
          throw err
        }
      }

      const result = await rotateRefreshToken(config.db, tables, refreshToken, jwtSecrets)

      if (result.kind === 'invalid') return null

      if (result.kind === 'reuse_detected') {
        return null
      }

      if (result.kind === 'grace' || result.kind === 'race_lost') {
        return {
          principal: toPrincipal(result.user.userId, result.user.sessionId, result.user.roles),
          accessToken: result.accessToken,
        }
      }

      return {
        principal: toPrincipal(result.user.userId, result.user.sessionId, result.user.roles),
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      }
    },

    async createUser(input) {
      const userId = crypto.randomUUID()
      const passwordHash = await passwords.hash(input.password)
      const roles = input.roles ?? ['user']
      await config.db.insert(tables.authUsers).values({
        id: userId,
        email: input.email.toLowerCase(),
        passwordHash,
        sessionVersion: 0,
        roles: JSON.stringify(roles),
        status: 'active',
        createdAt: new Date(),
      })
      return { userId }
    },

    async setPassword(userId: string, password: string): Promise<void> {
      const passwordHash = await passwords.hash(password)
      await config.db.transaction(async (tx) => {
        await tx
          .update(tables.authUsers)
          .set({ passwordHash })
          .where(eq(tables.authUsers.id, userId))
        await tx
          .update(tables.userSessions)
          .set({ status: 'revoked' })
          .where(eq(tables.userSessions.userId, userId))
        await bumpSessionVersion(tx, tables.authUsers, userId)
      })
    },

    async verifyPassword(password: string, storedHash: string): Promise<boolean> {
      return (await passwords.verify(password, storedHash)).ok
    },

    async listUsers(opts) {
      const limit = Math.min(Math.max(opts?.limit ?? 50, 1), 200)
      const offset = Math.max(opts?.offset ?? 0, 0)

      const [totalRow] = await config.db.select({ total: count() }).from(tables.authUsers)
      const rows = await config.db
        .select({
          id: tables.authUsers.id,
          email: tables.authUsers.email,
          roles: tables.authUsers.roles,
          status: tables.authUsers.status,
          createdAt: tables.authUsers.createdAt,
        })
        .from(tables.authUsers)
        .orderBy(tables.authUsers.createdAt, tables.authUsers.id)
        .limit(limit)
        .offset(offset)

      return {
        users: rows.map((row) => ({
          id: row.id,
          email: row.email,
          roles: parseRoles(row.roles),
          status: row.status === 'disabled' ? ('disabled' as const) : ('active' as const),
          createdAt: row.createdAt.toISOString(),
        })),
        total: Number(totalRow?.total ?? 0),
      }
    },

    async setUserRoles(userId: string, roles: string[]): Promise<void> {
      await assertUserExists(config.db, tables.authUsers, userId)
      await config.db
        .update(tables.authUsers)
        .set({ roles: JSON.stringify(roles) })
        .where(eq(tables.authUsers.id, userId))
      await bumpSessionVersion(config.db, tables.authUsers, userId)
    },

    enableUser: userId => reactivateUser(config.db, tables, userId),

    async disableUser(userId: string): Promise<void> {
      await assertUserExists(config.db, tables.authUsers, userId)
      await config.db
        .update(tables.authUsers)
        .set({ status: 'disabled' })
        .where(eq(tables.authUsers.id, userId))
      await config.db
        .update(tables.userSessions)
        .set({ status: 'revoked' })
        .where(eq(tables.userSessions.userId, userId))
      // A disabled user MUST lose EVERY credential class — PATs too, not just session cookies.
      await revokeServiceTokensForUser(config.db, tables.serviceTokens, userId)
      await bumpSessionVersion(config.db, tables.authUsers, userId)
    },
  }
}

/**
 * Returns the count of password hashes NOT on the current pepper version.
 * Zero means every active hash has been lazily upgraded — safe to drop the old version
 * from `PepperBinding.secrets` without opening a timing gap. See `shouldUpgradeHash` runbook.
 */
export async function countStalePasswordHashes<S extends Record<string, unknown>>(
  db: Querier<S>,
  currentPepperVersion: string,
  usersTable: typeof authUsers = authUsers,
): Promise<number> {
  // Pepper version must be a safe label (alphanumeric + hyphen/dot) — no LIKE metacharacters.
  // NB: `\w` would admit `_`, which is itself a SQL LIKE single-char wildcard — exclude it explicitly.
  if (!/^[a-zA-Z0-9.-]+$/.test(currentPepperVersion)) throw new Error(`invalid pepper version: ${currentPepperVersion}`)
  const prefix = `${SCHEME}$${currentPepperVersion}$`
  // Note: rows where storedIter > ITERATIONS (high-cost imports) will never be auto-upgraded by
  // signIn's lazy path (shouldUpgradeHash guards that). countStalePasswordHashes counts them as
  // stale — a deliberate conservative choice. Reach zero by manually re-hashing such rows.
  const [row] = await db
    .select({ n: count() })
    .from(usersTable)
    .where(and(isNotNull(usersTable.passwordHash), not(like(usersTable.passwordHash, `${prefix}%`))))
  return Number(row?.n ?? 0)
}

export {
  authUsers,
  userSessions,
  serviceTokens,
  customAuthSchema,
  authUsersCreationSql,
  userSessionsCreationSql,
  authUsersStatusMigrationSql,
  serviceTokensCreationSql,
  hashPassword,
  verifyPassword,
  signSession,
  verifySession as verifyAccessToken,
  rotateRefreshToken,
  bumpSessionVersion,
  issueServiceToken,
  listServiceTokensForUser,
  resolveServiceToken,
  revokeServiceToken,
  revokeServiceTokensForUser,
  ACCESS_TOKEN_TTL_SECS,
  REFRESH_TOKEN_TTL_SECS,
}
export type { PepperBinding } from './password.js'
export { shouldUpgradeHash } from './password.js'
export type { AccessClaims } from './session.js'

export { UserActivationError, isUserActivationError } from '../user-activation.js'
export type { UserActivationErrorCode } from '../user-activation.js'
