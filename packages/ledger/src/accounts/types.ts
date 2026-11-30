export type AccountKind = 'cash' | 'credit'
export type AccountStatus = 'active' | 'frozen'
export type ReservationUse = 'purchase' | 'payout'
export type AccountReservationState = 'reserved' | 'consumed' | 'released'
export type AccountEntryKind = 'credit' | 'reversal' | 'reservation' | 'restoration' | 'authorization'

export interface AccountTarget { accountId: string; ownerRef: string }
export interface Account {
  id: string
  ownerRef: string
  purpose: string
  currency: string
  kind: AccountKind
  status: AccountStatus
  createdAt: Date
}
export interface OpenAccountInput { ownerRef: string; purpose: string; currency: string; kind: AccountKind }
export interface AccountBalance {
  account: Account
  pendingMinor: bigint
  maturedMinor: bigint
  carriedDebtMinor: bigint
  withdrawableMinor: bigint
  lifetimeEarnedMinor: bigint
}
export interface CreditAccountInput extends AccountTarget {
  operationId: string
  amountMinor: bigint
  currency: string
  sourceType: string
  sourceId: string
  matureAt: Date
  withdrawableAt: Date | null
}
export interface ReverseAccountCreditInput extends AccountTarget {
  creditId: string
  operationId: string
  amountMinor: bigint
  currency: string
}
export interface ReserveAccountFundsInput extends AccountTarget {
  operationId: string
  amountMinor: bigint
  currency: string
  use: ReservationUse
}
export interface RestoreAccountFundsInput extends AccountTarget {
  reservationId: string
  operationId: string
  amountMinor: bigint
  currency: string
}
export interface AccountCredit {
  id: string
  accountId: string
  amountMinor: bigint
  currency: string
  sourceType: string
  sourceId: string
  matureAt: Date
  originalWithdrawableAt: Date | null
  withdrawableAt: Date | null
  reversedMinor: bigint
  matured: boolean
}
export interface AccountReservation {
  id: string
  accountId: string
  amountMinor: bigint
  currency: string
  use: ReservationUse
  restoredMinor: bigint
  state: AccountReservationState
}
export interface AccountReversal { id: string; accountId: string; creditId: string; amountMinor: bigint; currency: string }
export interface AccountRestoration { id: string; accountId: string; reservationId: string; amountMinor: bigint; currency: string }
export interface AccountMaturityResult { processed: number; remainingDue: boolean }
