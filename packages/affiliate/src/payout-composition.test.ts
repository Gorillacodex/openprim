import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { withTransactionIdentity, getTransactionIdentity, isTransactionCapabilityError, type PostgresTransaction } from '@platform-modules/db'
import { creditAccount, getAccountBalance, openAccount, pushAccountsSchema, accountReservations } from '@platform-modules/ledger/accounts'
import { PayoutError, type PayoutProvider } from '@platform-modules/billing/payouts'
import { makeTestDb, closeTestDb, resetTables, type TestDb } from './test/pglite-db.js'
import type { HarnessSchema } from './test/harness-schema.js'
import { affiliatePayoutsTable, affiliatePayoutTransfersTable } from './schema.js'
import { requestReviewedPayout, requestReviewedPayoutInTransaction, cancelReviewedPayout,
  cancelReviewedPayoutInTransaction, getReviewedPayout, sendReviewedPayout, reconcileReviewedPayout,
  migrateReviewedPayoutFunding, type ReviewedPayoutsDbSchema, type ReviewedPayoutPreflight } from './payouts.js'

let db: TestDb
let accountId: string, ownerRef: string
const approval = { kind: 'manual' as const, actorId: 'actual-administrator' }
beforeAll(async () => {
  db = withTransactionIdentity(await makeTestDb())
  await pushAccountsSchema(db); await migrateReviewedPayoutFunding(db)
})
beforeEach(async () => {
  await resetTables(db)
  await db.execute(sql`TRUNCATE ledger_account CASCADE`)
  ownerRef = crypto.randomUUID()
  const account = await db.transaction(tx => openAccount(tx, { ownerRef, purpose: 'seller-proceeds', currency: 'USD', kind: 'cash' }))
  accountId = account.id
  await db.transaction(tx => creditAccount(tx, { accountId, ownerRef, operationId: 'original-sale', amountMinor: 10000n,
    currency: 'USD', sourceType: 'order', sourceId: 'original-order', matureAt: new Date(0), withdrawableAt: new Date(0) }))
})
afterAll(closeTestDb)
const funding = () => ({ kind: 'account' as const, accountId, ownerRef })
const input = () => ({ payoutId: crypto.randomUUID(), funding: funding(), amountMinor: 5000n, minimumMinor: 100n,
  provider: 'fixture', currency: 'USD', recipient: { kind: 'account' as const, id: 'verified-recipient' } })
const balance = () => getAccountBalance(db, { accountId, ownerRef })
function provider(): PayoutProvider {
  return { provider: 'fixture', submitPayout: vi.fn(async () => ({ status: 'unknown' as const, code: 'RESPONSE_LOST' })),
    readPayout: vi.fn(async () => ({ status: 'paid' as const, providerRef: 'verified-ref' })) }
}

describe('reviewed payout atomic composition', () => {
  it('reserves in an authentic outer transaction and replays the same existing request', async () => {
    const request = input()
    const result = await db.transaction(tx => requestReviewedPayoutInTransaction(tx, request))
    expect(result.state).toBe('ready')
    expect(await requestReviewedPayout(db, request)).toEqual(result)
    expect(await db.transaction(tx => requestReviewedPayoutInTransaction(tx, request))).toEqual(result)
    expect((await balance()).maturedMinor).toBe(5000n)
    expect(await db.select().from(accountReservations)).toHaveLength(1)
  })
  it('rolls back request, reservation and transfer when the outer consumer linkage fails', async () => {
    const request = input()
    await expect(db.transaction(async tx => {
      await requestReviewedPayoutInTransaction(tx, request)
      throw new Error('fixture-linkage-failure')
    })).rejects.toThrow('fixture-linkage-failure')
    expect(await db.select().from(affiliatePayoutsTable)).toHaveLength(0)
    expect(await db.select().from(affiliatePayoutTransfersTable)).toHaveLength(0)
    expect(await db.select().from(accountReservations)).toHaveLength(0)
    expect((await balance()).maturedMinor).toBe(10000n)
    expect((await requestReviewedPayout(db, request)).state).toBe('ready')
  })
  it('rolls back cancellation and principal restoration when the outer action fails', async () => {
    const request = input(); await requestReviewedPayout(db, request)
    const cancellation = { payoutId: request.payoutId, funding: request.funding }
    await expect(db.transaction(async tx => {
      await cancelReviewedPayoutInTransaction(tx, cancellation)
      throw new Error('fixture-cancellation-linkage')
    })).rejects.toThrow('fixture-cancellation-linkage')
    expect((await getReviewedPayout(db, funding(), request.payoutId)).state).toBe('ready')
    expect((await balance()).maturedMinor).toBe(5000n)
    const result = await db.transaction(tx => cancelReviewedPayoutInTransaction(tx, cancellation))
    expect(result.state).toBe('cancelled')
    expect(await cancelReviewedPayout(db, cancellation)).toEqual(result)
    expect((await balance()).maturedMinor).toBe(10000n)
  })
  it('scopes reads and nested cancellation to the original funding identity before revealing it', async () => {
    const request = input(); await requestReviewedPayout(db, request)
    const another = await db.transaction(tx => openAccount(tx, { ownerRef, purpose: 'other-purpose', currency: 'USD', kind: 'cash' }))
    for (const source of [{ ...funding(), ownerRef: 'foreign' }, { ...funding(), accountId: another.id }]) {
      await expect(getReviewedPayout(db, source, request.payoutId)).rejects.toMatchObject({ code: 'PAYOUT_NOT_FOUND' })
    }
    await expect(getReviewedPayout(db, funding(), crypto.randomUUID())).rejects.toMatchObject({ code: 'PAYOUT_NOT_FOUND' })
    await expect(db.transaction(tx => cancelReviewedPayoutInTransaction(tx, { payoutId: request.payoutId, funding: { ...funding(), ownerRef: 'foreign' } })))
      .rejects.toMatchObject({ code: 'PAYOUT_NOT_FOUND' })
    expect((await balance()).maturedMinor).toBe(5000n)
  })
  it('rejects plain and expired transactions for the nested public operations', async () => {
    await expect(requestReviewedPayoutInTransaction(db as unknown as PostgresTransaction<ReviewedPayoutsDbSchema>, input())).rejects.toSatisfy(isTransactionCapabilityError)
    const expired = await db.transaction(async tx => tx)
    await expect(requestReviewedPayoutInTransaction(expired, input())).rejects.toSatisfy(isTransactionCapabilityError)
    await expect(cancelReviewedPayoutInTransaction(expired, { payoutId: crypto.randomUUID(), funding: funding() })).rejects.toSatisfy(isTransactionCapabilityError)
  })
  it('refuses an unapplied source change before claiming or calling the provider', async () => {
    const request = input(); await requestReviewedPayout(db, request)
    const rail = provider()
    const check = vi.fn<ReviewedPayoutPreflight<HarnessSchema>['check']>(async tx => { expect(getTransactionIdentity(tx)).toBeTruthy(); throw new PayoutError('PAYOUT_FUNDS_CHANGED') })
    await expect(sendReviewedPayout(db, rail, { payoutId: request.payoutId, approval }, { check }))
      .rejects.toMatchObject({ code: 'PAYOUT_FUNDS_CHANGED' })
    expect(check).toHaveBeenCalledOnce()
    expect(rail.submitPayout).not.toHaveBeenCalled()
    expect((await getReviewedPayout(db, funding(), request.payoutId)).state).toBe('ready')
    expect((await balance()).maturedMinor).toBe(5000n)
  })
  it('captures the required source check and prevents its callback result from changing the provider tuple', async () => {
    const request = input(); await requestReviewedPayout(db, request)
    const rail = provider()
    const preflight = { check: vi.fn<ReviewedPayoutPreflight<HarnessSchema>['check']>(async (_tx, payout) => {
      Reflect.set(payout.recipient, 'id', 'untrusted-replacement')
      Reflect.set(payout.funding, 'ownerRef', 'different-owner')
    }) }
    const result = sendReviewedPayout(db, rail, { payoutId: request.payoutId, approval }, preflight)
    const original = preflight.check
    preflight.check = vi.fn(async () => { throw new Error('replaced-check') })
    expect((await result).state).toBe('unknown')
    expect(original).toHaveBeenCalledOnce()
    expect(preflight.check).not.toHaveBeenCalled()
    expect(rail.submitPayout).toHaveBeenCalledExactlyOnceWith({ payoutId: request.payoutId, amountMinor: 5000n,
      currency: 'USD', recipient: request.recipient })
    await sendReviewedPayout(db, rail, { payoutId: request.payoutId, approval }, preflight)
    expect(preflight.check).not.toHaveBeenCalled()
    expect((await reconcileReviewedPayout(db, rail, { payoutId: request.payoutId, providerRef: 'verified-ref' })).state).toBe('paid')
    expect(rail.submitPayout).toHaveBeenCalledOnce()
  })
  it('refuses malformed optional source checks rather than silently omitting them', async () => {
    const request = input(); await requestReviewedPayout(db, request)
    const rail = provider()
    await expect(sendReviewedPayout(db, rail, { payoutId: request.payoutId, approval }, {} as never)).rejects.toMatchObject({ code: 'PAYOUT_INVALID_INPUT' })
    expect(rail.submitPayout).not.toHaveBeenCalled()
  })
})
