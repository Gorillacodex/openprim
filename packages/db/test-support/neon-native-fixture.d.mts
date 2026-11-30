import type { Client } from '@neondatabase/serverless'
import type { Pool } from 'pg'
export function startNeonNativeFixture(): Promise<{
  native: { pool: Pool; stop(): Promise<void> }
  state: { backendPids: Set<number>; faultConsumed: number; sleepAdmissions: number; nativeEnds: number; fault: undefined | 'connect-stall' | 'begin-fail' | 'rollback-fail' | 'lost-commit' | 'begin-stall' | 'commit-stall' | 'rollback-stall' | 'startup-stall'; opens: number; closes: number; allocations: number }
  clientSocketStates(): number[]
  injectClientSocketError(): void
  transportConfig(): Record<string, unknown>
  clientClass(Base: typeof Client): typeof Client
  inventory(): { sockets: number; allocations: number; closes: number }
  activeSleep(pids: number[]): Promise<number[]>
  backendGone(pids: number[]): Promise<{ elapsedMs: number; observedActive: boolean }>
  settle(): Promise<void>
  stop(): Promise<void>
}>
