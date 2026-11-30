import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { withTransactionIdentity } from '@platform-modules/db'
import { walletVesting } from '@platform-modules/ledger/vesting'
import { sweepWithdrawable, type MaturityHostStore } from './maturity-sweep.js'
import { makeTestDb, closeTestDb, type TestDb } from './test/pglite-db.js'

let db: TestDb
const host: MaturityHostStore = {
  getReferralSettings: async () => ({ holdDays: 1, disputeWindowDays: 1 }),
  getRedemptionFacts: async () => [],
}
beforeAll(async () => { db = withTransactionIdentity(await makeTestDb()) })
afterAll(async () => { await closeTestDb() })

describe('legacy affiliate sweep account isolation', () => {
  it('secaudit-account-legacy-isolation: does not enumerate or overwrite unrelated wallet purposes', async () => {
    const ownerId = 'ledger-account:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    await db.insert(walletVesting).values({ ownerId, maturedMinor: 123n, withdrawableMinor: 123n, lifetimeEarnedMinor: 123n })
    expect(await db.transaction(tx => sweepWithdrawable(tx, host))).toEqual({ updated: 0 })
    const [row] = await db.select().from(walletVesting).where(eq(walletVesting.ownerId, ownerId))
    expect(row?.withdrawableMinor).toBe(123n)
    expect(row?.maturedMinor).toBe(123n)
  })
})
