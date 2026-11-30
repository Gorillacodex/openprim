import * as v from './validate.js'
import { invalid } from './errors.js'

/** Source operations are constructed once here, then the ledger owns its distinct entry-key format. */
export function earningOperation(earningId: string, kind: 'credit' | 'authorization' | 'reversal', total?: bigint): string {
  const id = v.uuid(earningId, 'earningId')
  if (kind === 'reversal') v.money(total, 'reversedMinor', true)
  else if (total !== undefined) invalid('reversedMinor')
  return `seller-earning:v1:${JSON.stringify([id, kind, total?.toString() ?? null])}`
}
