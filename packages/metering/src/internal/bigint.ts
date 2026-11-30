export const MAX_BIGINT_DIGITS = 21
export const MAX_QUANTITY = 10n ** BigInt(MAX_BIGINT_DIGITS)

export function isWithinMagnitudeBound(value: bigint): boolean {
  return (value < 0n ? -value : value) < MAX_QUANTITY
}

export function asBigint(value: unknown, subject: string, field: string): bigint {
  const text =
    typeof value === 'bigint'
      ? value.toString()
      : typeof value === 'string' && /^-?\d+$/.test(value)
        ? value
        : undefined
  if (text !== undefined) {
    if (text.replace('-', '').length > MAX_BIGINT_DIGITS) {
      throw new Error(`metering ${subject} returned ${field} with too many digits`)
    }
    return BigInt(text)
  }
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value)
  throw new Error(`metering ${subject} returned invalid ${field}`)
}
