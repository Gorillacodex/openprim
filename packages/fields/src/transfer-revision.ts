export function parseTransferRevisionSourceVersion(value: unknown): number | string | undefined {
  if (typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)) return value
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value))) return undefined
  const version = Number(value)
  return Number.isSafeInteger(version) && version > 0 ? version : undefined
}
