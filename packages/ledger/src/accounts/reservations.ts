import { and, eq, gte } from 'drizzle-orm'
import { getTransactionIdentity, type PostgresTransaction, type Querier } from '@platform-modules/db'
import { appendEntry } from '../append.js'
import { debitWithRead } from '../debit-with-read.js'
import { walletVesting } from '../vesting-schema.js'
import { AccountError } from './errors.js'
import { accountReservations, accountRestorations, type AccountsDbSchema } from './schema.js'
import { assertActive, lockWallet, matchCurrency, refreshAvailability, verifyJournal, withAccount, type AccountRow } from './state.js'
import type { AccountReservation, AccountRestoration, AccountTarget, ReserveAccountFundsInput, RestoreAccountFundsInput } from './types.js'
import { amount, buildAccountEntryKey, capacity, copyTarget, currency, one, text, uuid } from './validation.js'

type ReservationRow = typeof accountReservations.$inferSelect

function reservationSnapshot(account: AccountRow, row: ReservationRow): AccountReservation {
  return { id: row.id, accountId: row.accountId, amountMinor: row.amountMinor, currency: account.currency,
    use: row.use, restoredMinor: row.restoredMinor, state: row.state }
}

async function loadReservation<S extends AccountsDbSchema>(q: Querier<S>, account: AccountRow, reservationId: string): Promise<ReservationRow> {
  const [row] = await q.select().from(accountReservations)
    .where(and(eq(accountReservations.id, reservationId), eq(accountReservations.accountId, account.id))).limit(1)
  if (!row) throw new AccountError('ACCOUNT_NOT_FOUND')
  await verifyJournal(q, row.id, -row.amountMinor, account.currency)
  return row
}

/** Reserve already-matured principal once; cash eligibility is additionally required for payouts. */
export async function reserveAccountFunds<S extends AccountsDbSchema>(tx: PostgresTransaction<S>, input: ReserveAccountFundsInput): Promise<AccountReservation> {
  getTransactionIdentity(tx)
  const target = copyTarget(input)
  const request = { ...target, operationId: text(input.operationId, 'operationId', 200), amountMinor: amount(input.amountMinor),
    currency: currency(input.currency), use: input.use }
  if (request.use !== 'purchase' && request.use !== 'payout') throw new AccountError('ACCOUNT_INVALID_INPUT', 'use')
  return withAccount(tx, target, async (scoped, account) => {
    matchCurrency(account, request.currency)
    const [existing] = await scoped.select().from(accountReservations)
      .where(and(eq(accountReservations.accountId, account.id), eq(accountReservations.operationId, request.operationId))).limit(1)
    if (existing) {
      if (existing.amountMinor !== request.amountMinor || existing.use !== request.use) throw new AccountError('ACCOUNT_CONFLICT')
      await verifyJournal(scoped, existing.id, -existing.amountMinor, account.currency)
      return reservationSnapshot(account, existing)
    }
    assertActive(account)
    if (request.use === 'payout' && account.kind !== 'cash') throw new AccountError('ACCOUNT_CREDIT_CASHOUT')
    await refreshAvailability(scoped, account)
    const result = await debitWithRead<S, typeof walletVesting.$inferSelect>(scoped, {
      key: buildAccountEntryKey(account.id, 'reservation', account.id, request.operationId), currency: account.currency,
      reason: 'account_reservation', ref: { accountId: account.id, use: request.use },
      lock: { table: walletVesting, where: eq(walletVesting.ownerId, account.walletOwnerId) },
    }, rows => {
      const wallet = one(rows)
      const spendable = wallet.maturedMinor - wallet.carriedDebtMinor
      if (spendable < request.amountMinor || (request.use === 'payout' && wallet.withdrawableMinor < request.amountMinor)) {
        throw new AccountError('ACCOUNT_INSUFFICIENT_FUNDS')
      }
      return { delta: -request.amountMinor, apply: async q => {
        one(await q.update(walletVesting).set({ maturedMinor: wallet.maturedMinor - request.amountMinor, updatedAt: new Date() })
          .where(and(eq(walletVesting.ownerId, account.walletOwnerId), gte(walletVesting.maturedMinor, request.amountMinor))).returning({ ownerId: walletVesting.ownerId }))
      } }
    })
    if (!result.inserted || result.id === null) throw new AccountError('ACCOUNT_INVARIANT')
    const saved = one(await scoped.insert(accountReservations).values({ id: result.id, accountId: account.id,
      operationId: request.operationId, amountMinor: request.amountMinor, use: request.use }).returning())
    await refreshAvailability(scoped, account)
    return reservationSnapshot(account, saved)
  })
}

/** Restore a verified failed/cancelled payment or refund. This is principal, never a new earning. */
export async function restoreAccountFunds<S extends AccountsDbSchema>(tx: PostgresTransaction<S>, input: RestoreAccountFundsInput): Promise<AccountRestoration> {
  getTransactionIdentity(tx)
  const target = copyTarget(input)
  const request = { ...target, reservationId: uuid(input.reservationId, 'reservationId'), operationId: text(input.operationId, 'operationId', 200),
    amountMinor: amount(input.amountMinor), currency: currency(input.currency) }
  return withAccount(tx, target, async (scoped, account) => {
    matchCurrency(account, request.currency)
    const [existing] = await scoped.select().from(accountRestorations)
      .where(and(eq(accountRestorations.accountId, account.id), eq(accountRestorations.operationId, request.operationId))).limit(1)
    if (existing) {
      if (existing.reservationId !== request.reservationId || existing.amountMinor !== request.amountMinor) throw new AccountError('ACCOUNT_CONFLICT')
      await verifyJournal(scoped, existing.id, existing.amountMinor, account.currency)
      return { id: existing.id, accountId: account.id, reservationId: existing.reservationId, amountMinor: existing.amountMinor, currency: account.currency }
    }
    const reservation = await loadReservation(scoped, account, request.reservationId)
    if (request.amountMinor > reservation.amountMinor - reservation.restoredMinor) throw new AccountError('ACCOUNT_RESTORE_EXCEEDS_RESERVATION')
    const wallet = await lockWallet(scoped, account)
    const principal = wallet.maturedMinor + request.amountMinor
    const offset = principal < wallet.carriedDebtMinor ? principal : wallet.carriedDebtMinor
    const maturedMinor = principal - offset
    const carriedDebtMinor = wallet.carriedDebtMinor - offset
    capacity(maturedMinor); capacity(carriedDebtMinor)
    const entry = await appendEntry(scoped, { key: buildAccountEntryKey(account.id, 'restoration', reservation.id, request.operationId),
      delta: request.amountMinor, currency: account.currency, reason: 'account_restoration', ref: { accountId: account.id, reservationId: reservation.id } })
    if (!entry.inserted || entry.id === null) throw new AccountError('ACCOUNT_INVARIANT')
    one(await scoped.insert(accountRestorations).values({ id: entry.id, accountId: account.id, reservationId: reservation.id,
      operationId: request.operationId, amountMinor: request.amountMinor }).returning({ id: accountRestorations.id }))
    const restoredMinor = reservation.restoredMinor + request.amountMinor
    one(await scoped.update(accountReservations).set({ restoredMinor, state: restoredMinor === reservation.amountMinor ? 'released' : reservation.state })
      .where(and(eq(accountReservations.id, reservation.id), eq(accountReservations.accountId, account.id))).returning({ id: accountReservations.id }))
    one(await scoped.update(walletVesting).set({ maturedMinor, carriedDebtMinor, updatedAt: new Date() })
      .where(eq(walletVesting.ownerId, account.walletOwnerId)).returning({ ownerId: walletVesting.ownerId }))
    await refreshAvailability(scoped, account)
    return { id: entry.id, accountId: account.id, reservationId: reservation.id, amountMinor: request.amountMinor, currency: account.currency }
  })
}

/** Record a committed payment without debiting again, even when the account was subsequently frozen. */
export async function consumeAccountReservation<S extends AccountsDbSchema>(tx: PostgresTransaction<S>, input: AccountTarget, reservationId: string): Promise<AccountReservation> {
  getTransactionIdentity(tx)
  const target = copyTarget(input)
  const id = uuid(reservationId, 'reservationId')
  return withAccount(tx, target, async (scoped, account) => {
    const row = await loadReservation(scoped, account, id)
    if (row.state === 'released') throw new AccountError('ACCOUNT_INVALID_RESERVATION')
    if (row.state === 'consumed') return reservationSnapshot(account, row)
    const saved = one(await scoped.update(accountReservations).set({ state: 'consumed' })
      .where(and(eq(accountReservations.id, id), eq(accountReservations.accountId, account.id), eq(accountReservations.state, 'reserved'))).returning())
    return reservationSnapshot(account, saved)
  })
}

/** Recheck full outstanding payout funding; a clamped display balance cannot authorize a deficit. */
export async function assertAccountPayoutReady<S extends AccountsDbSchema>(tx: PostgresTransaction<S>, input: AccountTarget, reservationId: string): Promise<AccountReservation> {
  getTransactionIdentity(tx)
  const target = copyTarget(input)
  const id = uuid(reservationId, 'reservationId')
  return withAccount(tx, target, async (scoped, account) => {
    assertActive(account)
    if (account.kind !== 'cash') throw new AccountError('ACCOUNT_CREDIT_CASHOUT')
    const row = await loadReservation(scoped, account, id)
    if (row.use !== 'payout' || row.state !== 'reserved' || row.restoredMinor !== 0n) throw new AccountError('ACCOUNT_INVALID_RESERVATION')
    const { eligibleMinor, paidMinor, wallet } = await refreshAvailability(scoped, account)
    if (wallet.carriedDebtMinor > 0n || eligibleMinor < paidMinor) throw new AccountError('ACCOUNT_FUNDS_CHANGED')
    return reservationSnapshot(account, row)
  })
}
