import { and, asc, eq, gte, isNull, lte, sql } from 'drizzle-orm'
import { getTransactionIdentity, type PostgresTransaction, type Querier } from '@platform-modules/db'
import { appendEntry } from '../append.js'
import { ledgerEntryVesting, walletVesting } from '../vesting-schema.js'
import { accrueVesting, promoteEntries, setEntryWithdrawableAt, settleClawback } from '../vesting.js'
import { AccountError } from './errors.js'
import { accountAuthorizations, accountCredits, accountReversals, type AccountsDbSchema } from './schema.js'
import { lockWallet, matchCurrency, refreshAvailability, verifyJournal, withAccount, type AccountRow } from './state.js'
import type { AccountCredit, AccountMaturityResult, AccountReversal, AccountTarget, CreditAccountInput, ReverseAccountCreditInput } from './types.js'
import { amount, buildAccountEntryKey, capacity, copyTarget, currency, date, identifier, one, text, uuid } from './validation.js'

type CreditRow = typeof accountCredits.$inferSelect

async function loadCredit<S extends AccountsDbSchema>(q: Querier<S>, account: AccountRow, creditId: string): Promise<AccountCredit> {
  const [row] = await q.select({ credit: accountCredits, vesting: ledgerEntryVesting }).from(accountCredits)
    .leftJoin(ledgerEntryVesting, eq(ledgerEntryVesting.entryId, accountCredits.id))
    .where(and(eq(accountCredits.accountId, account.id), eq(accountCredits.id, creditId))).limit(1)
  if (!row) throw new AccountError('ACCOUNT_NOT_FOUND')
  if (!row.vesting) throw new AccountError('ACCOUNT_INVARIANT')
  await verifyJournal(q, row.credit.id, row.credit.amountMinor, account.currency)
  return { id: row.credit.id, accountId: account.id, amountMinor: row.credit.amountMinor,
    currency: account.currency, sourceType: row.credit.sourceType, sourceId: row.credit.sourceId,
    matureAt: row.credit.matureAt, originalWithdrawableAt: row.credit.originalWithdrawableAt,
    withdrawableAt: row.vesting.withdrawableAt, reversedMinor: row.credit.reversedMinor,
    matured: row.vesting.sweptAt !== null }
}

function sameDate(a: Date | null, b: Date | null): boolean {
  return a?.getTime() === b?.getTime()
}

function checkCreditReplay(row: CreditRow, input: CreditAccountInput): void {
  if (row.amountMinor !== input.amountMinor || row.sourceType !== input.sourceType || row.sourceId !== input.sourceId
    || !sameDate(row.matureAt, input.matureAt) || !sameDate(row.originalWithdrawableAt, input.withdrawableAt)) {
    throw new AccountError('ACCOUNT_CONFLICT')
  }
}

/** Append one genuine earning and accrue the existing vesting projection in the same savepoint. */
export async function creditAccount<S extends AccountsDbSchema>(tx: PostgresTransaction<S>, input: CreditAccountInput): Promise<AccountCredit> {
  getTransactionIdentity(tx)
  const target = copyTarget(input)
  const request: CreditAccountInput = { ...target, operationId: text(input.operationId, 'operationId', 200),
    amountMinor: amount(input.amountMinor), currency: currency(input.currency),
    sourceType: identifier(input.sourceType, 'sourceType'), sourceId: text(input.sourceId, 'sourceId', 200),
    matureAt: date(input.matureAt, 'matureAt'),
    withdrawableAt: input.withdrawableAt === null ? null : date(input.withdrawableAt, 'withdrawableAt') }
  return withAccount(tx, target, async (scoped, account) => {
    matchCurrency(account, request.currency)
    const [existing] = await scoped.select().from(accountCredits)
      .where(and(eq(accountCredits.accountId, account.id), eq(accountCredits.operationId, request.operationId))).limit(1)
    if (existing) {
      checkCreditReplay(existing, request)
      return loadCredit(scoped, account, existing.id)
    }
    const wallet = await lockWallet(scoped, account)
    capacity(wallet.lifetimeEarnedMinor + request.amountMinor)
    // Each bucket is bounded independently; existing helpers decide immediate versus pending maturity.
    capacity(wallet.pendingMinor + request.amountMinor)
    capacity(wallet.maturedMinor + (request.amountMinor > wallet.carriedDebtMinor ? request.amountMinor - wallet.carriedDebtMinor : 0n))
    const entry = await appendEntry(scoped, {
      key: buildAccountEntryKey(account.id, 'credit', account.id, request.operationId), delta: request.amountMinor,
      currency: account.currency, reason: 'account_credit', ref: { accountId: account.id, sourceType: request.sourceType, sourceId: request.sourceId },
    })
    if (!entry.inserted || entry.id === null) throw new AccountError('ACCOUNT_INVARIANT')
    await accrueVesting(scoped, { ownerId: account.walletOwnerId, entryId: entry.id, amountMinor: request.amountMinor, matureAt: request.matureAt })
    await setEntryWithdrawableAt(scoped, { entryId: entry.id, withdrawableAt: request.withdrawableAt })
    one(await scoped.insert(accountCredits).values({ id: entry.id, accountId: account.id, operationId: request.operationId,
      amountMinor: request.amountMinor, sourceType: request.sourceType, sourceId: request.sourceId,
      matureAt: request.matureAt, originalWithdrawableAt: request.withdrawableAt }).returning({ id: accountCredits.id }))
    await refreshAvailability(scoped, account)
    return loadCredit(scoped, account, entry.id)
  })
}

/** Reverse only the named original earning, never another source's principal. */
export async function reverseAccountCredit<S extends AccountsDbSchema>(tx: PostgresTransaction<S>, input: ReverseAccountCreditInput): Promise<AccountReversal> {
  getTransactionIdentity(tx)
  const target = copyTarget(input)
  const request = { ...target, creditId: uuid(input.creditId, 'creditId'), operationId: text(input.operationId, 'operationId', 200),
    amountMinor: amount(input.amountMinor), currency: currency(input.currency) }
  return withAccount(tx, target, async (scoped, account) => {
    matchCurrency(account, request.currency)
    const [existing] = await scoped.select().from(accountReversals)
      .where(and(eq(accountReversals.accountId, account.id), eq(accountReversals.operationId, request.operationId))).limit(1)
    if (existing) {
      if (existing.creditId !== request.creditId || existing.amountMinor !== request.amountMinor) throw new AccountError('ACCOUNT_CONFLICT')
      await verifyJournal(scoped, existing.id, -existing.amountMinor, account.currency)
      return { id: existing.id, accountId: account.id, creditId: existing.creditId, amountMinor: existing.amountMinor, currency: account.currency }
    }
    const credit = await loadCredit(scoped, account, request.creditId)
    if (request.amountMinor > credit.amountMinor - credit.reversedMinor) throw new AccountError('ACCOUNT_REVERSAL_EXCEEDS_CREDIT')
    const wallet = await lockWallet(scoped, account)
    if (!credit.matured && wallet.pendingMinor < request.amountMinor) throw new AccountError('ACCOUNT_INVARIANT')
    if (credit.matured) capacity(wallet.carriedDebtMinor + (request.amountMinor > wallet.maturedMinor ? request.amountMinor - wallet.maturedMinor : 0n))
    const entry = await appendEntry(scoped, { key: buildAccountEntryKey(account.id, 'reversal', credit.id, request.operationId),
      delta: -request.amountMinor, currency: account.currency, reason: 'account_reversal', ref: { accountId: account.id, creditId: credit.id } })
    if (!entry.inserted || entry.id === null) throw new AccountError('ACCOUNT_INVARIANT')
    one(await scoped.insert(accountReversals).values({ id: entry.id, accountId: account.id, creditId: credit.id,
      operationId: request.operationId, amountMinor: request.amountMinor }).returning({ id: accountReversals.id }))
    one(await scoped.update(accountCredits).set({ reversedMinor: credit.reversedMinor + request.amountMinor })
      .where(and(eq(accountCredits.id, credit.id), eq(accountCredits.accountId, account.id))).returning({ id: accountCredits.id }))
    if (credit.matured) {
      await settleClawback(scoped, { ownerId: account.walletOwnerId, amountMinor: request.amountMinor })
    } else {
      // Reject a projection mismatch before applying a pending refund.
      one(await scoped.update(walletVesting).set({ pendingMinor: sql`${walletVesting.pendingMinor} - ${request.amountMinor}`, updatedAt: new Date() })
        .where(and(eq(walletVesting.ownerId, account.walletOwnerId), gte(walletVesting.pendingMinor, request.amountMinor))).returning({ ownerId: walletVesting.ownerId }))
    }
    await refreshAvailability(scoped, account)
    return { id: entry.id, accountId: account.id, creditId: credit.id, amountMinor: request.amountMinor, currency: account.currency }
  })
}

/** Persist the actual authorization event; retries cannot replace its date or source. */
export async function authorizeAccountCredit<S extends AccountsDbSchema>(
  tx: PostgresTransaction<S>, input: AccountTarget, creditId: string, operationId: string, withdrawableAt: Date,
): Promise<AccountCredit> {
  getTransactionIdentity(tx)
  const target = copyTarget(input)
  const request = { creditId: uuid(creditId, 'creditId'), operationId: text(operationId, 'operationId', 200), withdrawableAt: date(withdrawableAt, 'withdrawableAt') }
  return withAccount(tx, target, async (scoped, account) => {
    const credit = await loadCredit(scoped, account, request.creditId)
    const [existing] = await scoped.select().from(accountAuthorizations)
      .where(and(eq(accountAuthorizations.accountId, account.id), eq(accountAuthorizations.operationId, request.operationId))).limit(1)
    if (existing && (existing.creditId !== request.creditId || !sameDate(existing.withdrawableAt, request.withdrawableAt))) throw new AccountError('ACCOUNT_CONFLICT')
    if (credit.withdrawableAt !== null && !sameDate(credit.withdrawableAt, request.withdrawableAt)) throw new AccountError('ACCOUNT_CONFLICT')
    if (!existing) {
      one(await scoped.insert(accountAuthorizations).values({ accountId: account.id, ...request }).returning({ creditId: accountAuthorizations.creditId }))
      await setEntryWithdrawableAt(scoped, { entryId: credit.id, withdrawableAt: request.withdrawableAt })
    } else if (!sameDate(credit.withdrawableAt, existing.withdrawableAt)) {
      throw new AccountError('ACCOUNT_INVARIANT')
    }
    await refreshAvailability(scoped, account)
    return loadCredit(scoped, account, credit.id)
  })
}

/** Bounded maturity of original net earns; zero-net entries are swept without minting principal. */
export async function matureAccountCredits<S extends AccountsDbSchema>(tx: PostgresTransaction<S>, input: AccountTarget, limit: number): Promise<AccountMaturityResult> {
  getTransactionIdentity(tx)
  const target = copyTarget(input)
  if (!Number.isInteger(limit) || limit < 1 || limit > 256) throw new AccountError('ACCOUNT_INVALID_INPUT', 'limit')
  return withAccount(tx, target, async (scoped, account) => {
    const candidates = await scoped.select({ id: accountCredits.id, amountMinor: accountCredits.amountMinor, reversedMinor: accountCredits.reversedMinor })
      .from(accountCredits).innerJoin(ledgerEntryVesting, eq(ledgerEntryVesting.entryId, accountCredits.id))
      .where(and(eq(accountCredits.accountId, account.id), isNull(ledgerEntryVesting.sweptAt), lte(ledgerEntryVesting.matureAt, sql`now()`)))
      .orderBy(asc(ledgerEntryVesting.matureAt), asc(accountCredits.id)).limit(limit + 1)
    const selected = candidates.slice(0, limit)
    if (selected.length) {
      const net = selected.reduce((sum, credit) => sum + credit.amountMinor - credit.reversedMinor, 0n)
      const wallet = await lockWallet(scoped, account)
      if (net > wallet.pendingMinor) throw new AccountError('ACCOUNT_INVARIANT')
      capacity(wallet.maturedMinor + (net > wallet.carriedDebtMinor ? net - wallet.carriedDebtMinor : 0n))
      await promoteEntries(scoped, { earnEntryIds: selected.map(credit => ({ entryId: credit.id, ownerId: account.walletOwnerId })),
        perOwnerDeltas: [{ ownerId: account.walletOwnerId, deltaMinor: net }] })
    }
    await refreshAvailability(scoped, account)
    return { processed: selected.length, remainingDue: candidates.length > limit }
  })
}
