import type { PostgresTransaction } from '@platform-modules/db'
import type { InventorySchema } from './schema.js'

export interface StockReservationTarget { reservationId: string; holderRef: string }
export type StockCommitmentState = 'draft' | 'committed' | 'paid' | 'cancelled' | 'unknown'
export interface StockCommitmentFacts extends StockReservationTarget {
  skuId: string
  qty: number
  state: StockCommitmentState
}
/** Locks the authoritative source in this transaction. No provider I/O or client-supplied payment verdict. */
export interface StockCommitmentReader<S extends InventorySchema> {
  readCommitment(tx: PostgresTransaction<S>, target: StockReservationTarget): Promise<StockCommitmentFacts | null>
}
export interface StockReservation extends StockReservationTarget {
  skuId: string
  qty: number
  expiresAt: Date
  committedAt: Date | null
  consumedAt: Date | null
  releasedAt: Date | null
}
