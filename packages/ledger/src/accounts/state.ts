import { and, eq, isNotNull, lte, sql } from 'drizzle-orm'
import { getTransactionIdentity, type PostgresTransaction, type Querier } from '@platform-modules/db'
import { ledgerEntries, walletBalances } from '../schema.js'
import { ledgerEntryVesting, walletVesting } from '../vesting-schema.js'
import { recomputeWithdrawable } from '../vesting.js'
import { AccountError } from './errors.js'
import { accountCredits, accountReservations, ledgerAccounts, type AccountsDbSchema } from './schema.js'
import type { Account, AccountBalance, AccountStatus, AccountTarget, OpenAccountInput } from './types.js'
import { capacity, copyTarget, currency, identifier, object, one, text } from './validation.js'

export type AccountRow = typeof ledgerAccounts.$inferSelect

export function snapshotAccount(row: AccountRow): Account {
  return { id: row.id, ownerRef: row.ownerRef, purpose: row.purpose, currency: row.currency,
    kind: row.kind, status: row.status, createdAt: row.createdAt }
}

export async function accountRow<S extends AccountsDbSchema>(q: Querier<S>, target: AccountTarget, lock = false): Promise<AccountRow | undefined> {
  const query = q.select().from(ledgerAccounts)
    .where(and(eq(ledgerAccounts.id, target.accountId), eq(ledgerAccounts.ownerRef, target.ownerRef))).limit(1)
  const [row] = await (lock ? query.for('update') : query)
  return row
}

export async function withAccount<S extends AccountsDbSchema, T>(
  tx: PostgresTransaction<S>, target: AccountTarget,
  fn: (scoped: PostgresTransaction<S>, account: AccountRow) => Promise<T>,
): Promise<T> {
  getTransactionIdentity(tx)
  return tx.transaction(async scoped => {
    const account = await accountRow(scoped, target, true)
    if (!account) throw new AccountError('ACCOUNT_NOT_FOUND')
    return fn(scoped, account)
  })
}

export function matchCurrency(account: AccountRow, expected: string): void {
  if (account.currency !== expected) throw new AccountError('ACCOUNT_CURRENCY_MISMATCH')
}

export function assertActive(account: AccountRow): void {
  if (account.status !== 'active') throw new AccountError('ACCOUNT_FROZEN')
}

export async function lockWallet<S extends AccountsDbSchema>(tx: PostgresTransaction<S>, account: AccountRow): Promise<typeof walletVesting.$inferSelect> {
  return one(await tx.select().from(walletVesting).where(eq(walletVesting.ownerId, account.walletOwnerId)).for('update'))
}

export async function verifyJournal<S extends AccountsDbSchema>(q: Querier<S>, id: string, delta: bigint, expectedCurrency: string): Promise<void> {
  const [entry] = await q.select({ delta: ledgerEntries.delta, currency: ledgerEntries.currency }).from(ledgerEntries).where(eq(ledgerEntries.id, id)).limit(1)
  if (!entry || entry.delta !== delta || entry.currency !== expectedCurrency) throw new AccountError('ACCOUNT_INVARIANT')
}

/** Refresh the existing projection under the account lock, retaining UNCLAMPED coverage for approval. */
export async function refreshAvailability<S extends AccountsDbSchema>(tx: PostgresTransaction<S>, account: AccountRow): Promise<{
  eligibleMinor: bigint; paidMinor: bigint; wallet: typeof walletVesting.$inferSelect
}> {
  const wallet = await lockWallet(tx, account)
  let eligibleMinor = 0n
  let paidMinor = 0n
  if (account.kind === 'cash') {
    const [eligible] = await tx.select({ value: sql<string>`coalesce(sum(${accountCredits.amountMinor} - ${accountCredits.reversedMinor}), 0)::text` })
      .from(accountCredits).innerJoin(ledgerEntryVesting, eq(ledgerEntryVesting.entryId, accountCredits.id))
      .where(and(eq(accountCredits.accountId, account.id), isNotNull(ledgerEntryVesting.sweptAt),
        isNotNull(ledgerEntryVesting.withdrawableAt), lte(ledgerEntryVesting.withdrawableAt, sql`now()`)))
    const [paid] = await tx.select({ value: sql<string>`coalesce(sum(${accountReservations.amountMinor} - ${accountReservations.restoredMinor}), 0)::text` })
      .from(accountReservations).where(eq(accountReservations.accountId, account.id))
    eligibleMinor = BigInt(eligible?.value ?? '0')
    paidMinor = BigInt(paid?.value ?? '0')
    capacity(eligibleMinor); capacity(paidMinor)
  }
  const netMatured = wallet.maturedMinor > wallet.carriedDebtMinor ? wallet.maturedMinor - wallet.carriedDebtMinor : 0n
  // Bound the projection without throwing away the raw eligibility deficit returned above.
  const boundedEligible = eligibleMinor < paidMinor + netMatured ? eligibleMinor : paidMinor + netMatured
  await recomputeWithdrawable(tx, { ownerId: account.walletOwnerId }, async () => ({ eligibleMinor: boundedEligible, paidMinor }))
  return { eligibleMinor, paidMinor, wallet: await lockWallet(tx, account) }
}

/** Create an immutable pool; the internal wallet namespace is never supplied by a caller. */
export async function openAccount<S extends AccountsDbSchema>(tx: PostgresTransaction<S>, input: OpenAccountInput): Promise<Account> {
  getTransactionIdentity(tx)
  object(input)
  const request = { ownerRef: text(input.ownerRef, 'ownerRef', 512), purpose: identifier(input.purpose, 'purpose'), currency: currency(input.currency), kind: input.kind }
  if (request.kind !== 'cash' && request.kind !== 'credit') throw new AccountError('ACCOUNT_INVALID_INPUT', 'kind')
  return tx.transaction(async scoped => {
    const id = crypto.randomUUID()
    const walletOwnerId = `ledger-account:${id}`
    const [created] = await scoped.insert(ledgerAccounts).values({ id, walletOwnerId, ...request }).onConflictDoNothing().returning()
    if (!created) {
      const [existing] = await scoped.select().from(ledgerAccounts).where(and(
        eq(ledgerAccounts.ownerRef, request.ownerRef), eq(ledgerAccounts.purpose, request.purpose), eq(ledgerAccounts.currency, request.currency),
      )).for('update')
      if (!existing || existing.kind !== request.kind) throw new AccountError('ACCOUNT_CONFLICT')
      await lockWallet(scoped, existing)
      return snapshotAccount(existing)
    }
    const [legacy] = await scoped.select({ ownerId: walletBalances.ownerId }).from(walletBalances).where(eq(walletBalances.ownerId, walletOwnerId))
    if (legacy) throw new AccountError('ACCOUNT_CONFLICT')
    const [wallet] = await scoped.insert(walletVesting).values({ ownerId: walletOwnerId }).onConflictDoNothing().returning({ ownerId: walletVesting.ownerId })
    if (!wallet) throw new AccountError('ACCOUNT_CONFLICT')
    return snapshotAccount(created)
  })
}

export async function getAccount<S extends AccountsDbSchema>(q: Querier<S>, input: AccountTarget): Promise<Account | null> {
  const row = await accountRow(q, copyTarget(input))
  return row ? snapshotAccount(row) : null
}

/** One owner-scoped statement reads account identity and its actual stored projection. */
export async function getAccountBalance<S extends AccountsDbSchema>(q: Querier<S>, input: AccountTarget): Promise<AccountBalance> {
  const target = copyTarget(input)
  const [row] = await q.select({ account: ledgerAccounts, wallet: walletVesting }).from(ledgerAccounts)
    .leftJoin(walletVesting, eq(walletVesting.ownerId, ledgerAccounts.walletOwnerId))
    .where(and(eq(ledgerAccounts.id, target.accountId), eq(ledgerAccounts.ownerRef, target.ownerRef))).limit(1)
  if (!row) throw new AccountError('ACCOUNT_NOT_FOUND')
  if (!row.wallet) throw new AccountError('ACCOUNT_INVARIANT')
  return { account: snapshotAccount(row.account), pendingMinor: row.wallet.pendingMinor,
    maturedMinor: row.wallet.maturedMinor, carriedDebtMinor: row.wallet.carriedDebtMinor,
    withdrawableMinor: row.wallet.withdrawableMinor, lifetimeEarnedMinor: row.wallet.lifetimeEarnedMinor }
}

/** The host authorizes the status-management action; this operation enforces account ownership. */
export async function setAccountStatus<S extends AccountsDbSchema>(tx: PostgresTransaction<S>, input: AccountTarget, status: AccountStatus): Promise<Account> {
  getTransactionIdentity(tx)
  const target = copyTarget(input)
  if (status !== 'active' && status !== 'frozen') throw new AccountError('ACCOUNT_INVALID_INPUT', 'status')
  return withAccount(tx, target, async scoped => snapshotAccount(one(await scoped.update(ledgerAccounts).set({ status })
    .where(and(eq(ledgerAccounts.id, target.accountId), eq(ledgerAccounts.ownerRef, target.ownerRef))).returning())))
}
