/** Pure quota compare — host owns counters and tier tables. A size that is negative or no number is refused. */
export function checkStorageQuota(used: number, requested: number, limit: number): boolean {
  return requested >= 0 && used + requested <= limit
}
