export function runNeonNativeProfile(): Promise<{
  outcome: 'passed'; enabledPoolQueryViaFetch: true; actualWebSocketOpens: number;
  forbiddenHttpCalls: number; unsupportedConstructorPreconnect: true;
  inventory: { sockets: number; allocations: number; closes: number };
  childPgid: number; cleanupConfirmed: boolean
}>

export function runNeonNativeNegative(mode: 'timeout' | 'leader-exit' | 'identity-unavailable' | 'guard-rejected'): Promise<{
  result?: { code: number | null; signal: string | null };
  survivingDescendantObserved: boolean; survivingDescendant?: { pid: number; pgid: number; sid: number; start: string };
  trigger: string; childPgid: number; identityObserved: boolean; guardedKill: boolean;
  cleanupConfirmed: boolean; guardRejected: boolean; groupEmpty: boolean; childClosed: boolean; outcome: 'failed'
}>
