export interface InitdbCachedOptions {
  initdbBin: string
  dataDir: string
  user: string
  args?: readonly string[]
  env?: Record<string, string | undefined>
}

/**
 * Initializes an embedded Postgres data directory from a deterministic initdb template cache.
 * Falls back to running initdb directly when the cache cannot be used.
 * Throws if dataDir exists and is not empty (same contract as initdb itself).
 */
export declare function initdbCached(options: InitdbCachedOptions): Promise<void>

/** Test-only executable isolation on Linux CI; original argv stays literal and copied. */
export declare function postgresCommand(executable: string, args: readonly string[], env?: Record<string, string | undefined>): { file: string; args: string[] }
/** Fast-shutdown and await only the owned child; forced kill is a visible failure. */
export declare function stopPostgres(child: import('node:child_process').ChildProcess | undefined): Promise<void>

export interface PostgresPoolLifecycle {
  readonly totalCount: number
  on(event: 'connect' | 'remove', listener: (client: object) => void): unknown
  removeListener(event: 'connect' | 'remove', listener: (client: object) => void): unknown
  end(): Promise<void>
}
/** Install on an empty test pool; returned closer awaits every actual public remove event. */
export declare function trackPostgresPool(pool: PostgresPoolLifecycle): () => Promise<void>
