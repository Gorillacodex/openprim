// @vitest-environment node
/**
 * sweepStuckPayouts and resolveStuckPayout — payouts left in processing by a crash or a timeout.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import { sql, eq } from 'drizzle-orm'
import { walletVesting } from '@openprim/ledger/vesting'
import { makeTestDb, closeTestDb, resetTables, type TestDb } from './test/pglite-db.js'
import { createUser } from './test/fixtures.js'
import { affiliateEnrollmentsTable, affiliatePayoutsTable } from './schema.js'
import { cancelPayout, debitPayoutInTx, resolveStuckPayout, sweepStuckPayouts, type PayoutExecutor } from './payout.js'

const DAY_MS = 86_400_000

let testDb: TestDb

async function seedReferralSettings(db: TestDb): Promise<void> {
  await db.execute(sql`
    INSERT INTO referral_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING
  `)
}

async function seedEligibleMaturedCredit(
  db: TestDb,
  userId: string,
  amountMinor: bigint,
): Promise<void> {
  await seedReferralSettings(db)
  const { accrueCommission } = await import('./accrual.js')
  const sourceId = crypto.randomUUID()
  const pastMature = new Date(Date.now() - DAY_MS)

  await db.transaction((tx) =>
    accrueCommission(tx, {
      userId,
      amountMinor,
      entryType: 'affiliate_commission',
      sourceType: 'purchase',
      sourceId,
      matureAt: pastMature,
    }),
  )

  const entryResult = (await db.execute(sql`
    SELECT entry_id FROM affiliate_entries
    WHERE owner_id = ${userId} AND source_id = ${sourceId}
    LIMIT 1
  `)) as { rows: Array<{ entry_id: string }> }
  const entryId = entryResult.rows[0]!.entry_id

  await db.execute(sql`
    UPDATE ledger_entry_vesting
    SET withdrawable_at = ${pastMature.toISOString()}, swept_at = NOW()
    WHERE entry_id = ${entryId}
  `)
}

async function syncWithdrawable(db: TestDb, userId: string): Promise<void> {
  const { recomputeWithdrawable } = await import('@openprim/ledger/vesting')
  const { computeOwnerEligibleAndPaid } = await import('./maturity-sweep.js')
  await db.transaction(async (tx) => {
    await recomputeWithdrawable(tx, { ownerId: userId }, async () => {
      const { eligibleMinor, paidMinor } = await computeOwnerEligibleAndPaid(tx, userId)
      return { eligibleMinor, paidMinor }
    })
  })
}

async function seedOwnerCreditForPayout(
  db: TestDb,
  userId: string,
  maturedMinor: bigint,
): Promise<void> {
  await seedEligibleMaturedCredit(db, userId, maturedMinor)
}

async function seedVestingWallet(
  db: TestDb,
  userId: string,
  balances: { maturedMinor: bigint; withdrawableMinor: bigint },
): Promise<void> {
  await db.execute(sql`
    INSERT INTO wallet_vesting (
      owner_id, pending_minor, matured_minor, withdrawable_minor, lifetime_earned_minor
    ) VALUES (
      ${userId}, 0, ${balances.maturedMinor}, ${balances.withdrawableMinor},
      ${balances.maturedMinor + balances.withdrawableMinor}
    )
    ON CONFLICT (owner_id) DO UPDATE SET
      matured_minor = EXCLUDED.matured_minor,
      withdrawable_minor = EXCLUDED.withdrawable_minor,
      lifetime_earned_minor = EXCLUDED.lifetime_earned_minor,
      updated_at = NOW()
  `)
}

async function createEnrollment(db: TestDb, userId: string): Promise<{ id: string }> {
  const id = crypto.randomUUID()
  await db.execute(sql`
    INSERT INTO affiliate_enrollments (id, user_id, status, stripe_account_id, stripe_payouts_enabled)
    VALUES (${id}, ${userId}, 'active', ${`acct_${id}`}, true)
  `)
  return { id }
}

async function createPayoutRow(
  db: TestDb,
  args: {
    userId: string
    enrollmentId: string
    amountAgorot: bigint
    status?: string
    idempotencyKey?: string
  },
): Promise<{ id: string }> {
  const id = crypto.randomUUID()
  const idempotencyKey = args.idempotencyKey ?? `idem-${id}`
  const status = args.status ?? 'approved'
  await db.execute(sql`
    INSERT INTO affiliate_payouts (
      id, user_id, enrollment_id, amount_agorot, status, idempotency_key
    ) VALUES (
      ${id}, ${args.userId}, ${args.enrollmentId}, ${args.amountAgorot}, ${status}, ${idempotencyKey}
    )
  `)
  return { id }
}

async function seedStuckProcessing(
  db: TestDb,
  args: {
    payoutId: string
    userId: string
    amountMinor: bigint
    processingAt: Date
  },
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(affiliatePayoutsTable)
      .set({ status: 'processing', processingAt: args.processingAt })
      .where(eq(affiliatePayoutsTable.id, args.payoutId))
    await debitPayoutInTx(tx, args.userId, args.payoutId, args.amountMinor)
  })
}

async function stuckPayout(minutesAgo: number) {
  const { id: userId } = await createUser(testDb)
  const enrollment = await createEnrollment(testDb, userId)
  await seedOwnerCreditForPayout(testDb, userId, 5000n)
  await syncWithdrawable(testDb, userId)
  const payout = await createPayoutRow(testDb, { userId, enrollmentId: enrollment.id, amountAgorot: 2000n })
  await seedStuckProcessing(testDb, {
    payoutId: payout.id, userId, amountMinor: 2000n, processingAt: new Date(Date.now() - minutesAgo * 60 * 1000),
  })
  const state = async () => {
    const [row] = await testDb.select().from(affiliatePayoutsTable).where(eq(affiliatePayoutsTable.id, payout.id))
    const [vesting] = await testDb.select().from(walletVesting).where(eq(walletVesting.ownerId, userId))
    return { status: row!.status, transfer: row!.stripeTransferId, matured: vesting!.maturedMinor }
  }
  const stop = () => testDb.update(affiliateEnrollmentsTable).set({ status: 'suspended' }).where(eq(affiliateEnrollmentsTable.id, enrollment.id))
  return { id: payout.id, state, stop }
}

describe('sweepStuckPayouts — reclaim crash-stuck processing rows', () => {
  beforeAll(async () => {
    testDb = await makeTestDb()
  })

  afterAll(async () => {
    await closeTestDb()
  })

  beforeEach(async () => {
    await resetTables(testDb)
  })

  it('never gives the balance back while the outcome is unknown', async () => {
    const payout = await stuckPayout(11)
    expect(await sweepStuckPayouts(testDb, 10)).toEqual({ reclaimed: 0, unresolved: [payout.id] })
    const refusals: PayoutExecutor['execute'][] = [
      async () => { throw new Error('timeout') },
      async () => ({ ok: false, code: 'TRANSFER_FAILED', error: 'refused now' }),
    ]
    for (const execute of refusals) {
      expect(await sweepStuckPayouts(testDb, 10, { execute })).toEqual({ reclaimed: 0, unresolved: [payout.id] })
    }
    expect(await payout.state()).toEqual({ status: 'processing', transfer: null, matured: 3000n })
  })

  it('finishes a recent payout by sending it again under the same id', async () => {
    const payout = await stuckPayout(11)
    const sent: string[] = []
    const executor: PayoutExecutor = {
      execute: async (request) => { sent.push(request.payoutId); return { ok: true, externalRefs: { transferId: 'tr_original' } } },
    }
    expect(await sweepStuckPayouts(testDb, 10, executor)).toEqual({ reclaimed: 1, unresolved: [] })
    expect(sent).toEqual([payout.id])
    expect(await payout.state()).toEqual({ status: 'paid', transfer: 'tr_original', matured: 3000n })
  })

  it('does not send again once the provider may have forgotten the first attempt', async () => {
    const payout = await stuckPayout(24 * 60)
    let sent = 0
    const executor: PayoutExecutor = { execute: async () => { sent += 1; return { ok: true, externalRefs: {} } } }
    expect(await sweepStuckPayouts(testDb, 10, executor)).toEqual({ reclaimed: 0, unresolved: [payout.id] })
    expect(sent).toBe(0)
  })

  it('an administrator resolves it once, either way', async () => {
    const notSent = await stuckPayout(24 * 60 + 1)
    const outcome = { status: 'not_sent' as const, reason: 'no transfer at the provider' }
    expect(await resolveStuckPayout(testDb, { payoutId: notSent.id, outcome })).toBe('resolved')
    expect(await resolveStuckPayout(testDb, { payoutId: notSent.id, outcome })).toBe('not_waiting')
    expect(await notSent.state()).toEqual({ status: 'failed', transfer: null, matured: 5000n })

    const paid = await stuckPayout(60)
    expect(await resolveStuckPayout(testDb, { payoutId: paid.id, outcome })).toBe('too_early')
    expect(await resolveStuckPayout(testDb, { payoutId: paid.id, outcome: { status: 'paid', externalRefs: { transferId: 'tr_9' } } })).toBe('resolved')
    expect(await paid.state()).toEqual({ status: 'paid', transfer: 'tr_9', matured: 3000n })
  })

  it('looks at each payout again just before it is sent', async () => {
    const [one, two, three] = [await stuckPayout(30), await stuckPayout(20), await stuckPayout(20)]
    const sent: string[] = []
    const executor: PayoutExecutor = {
      execute: async ({ payoutId }) => {
        sent.push(payoutId)
        // While the first one is under way, the other owners are suspended.
        for (const other of [one, two, three].filter((payout) => payout.id !== payoutId)) await other.stop()
        return { ok: true, externalRefs: { transferId: 'tr_first' } }
      },
    }
    const result = await sweepStuckPayouts(testDb, 10, executor)
    expect(sent).toHaveLength(1)
    expect(result.reclaimed).toBe(1)
    expect(result.unresolved).toHaveLength(2)
  })

  it('cancels a payout that was never sent, less what a refund took in the meantime', async () => {
    const { id: userId } = await createUser(testDb)
    const enrollment = await createEnrollment(testDb, userId)
    await seedOwnerCreditForPayout(testDb, userId, 5000n)
    await syncWithdrawable(testDb, userId)
    const payout = await createPayoutRow(testDb, { userId, enrollmentId: enrollment.id, amountAgorot: 5000n })
    await testDb.transaction((tx) => debitPayoutInTx(tx, userId, payout.id, 5000n))
    await testDb.update(walletVesting).set({ carriedDebtMinor: 2000n }).where(eq(walletVesting.ownerId, userId))

    expect(await cancelPayout(testDb, { payoutId: payout.id })).toBe(true)
    expect(await cancelPayout(testDb, { payoutId: payout.id })).toBe(false)
    const [wallet] = await testDb.select().from(walletVesting).where(eq(walletVesting.ownerId, userId))
    expect(wallet).toMatchObject({ maturedMinor: 3000n, carriedDebtMinor: 0n, withdrawableMinor: 3000n })

    const underWay = await stuckPayout(20)
    expect(await cancelPayout(testDb, { payoutId: underWay.id })).toBe(false)
    expect((await underWay.state()).status).toBe('processing')
  })

  it('leaves a fresh processing row (within the window) untouched', async () => {
    const { id: userId } = await createUser(testDb)
    const enrollment = await createEnrollment(testDb, userId)
    await seedOwnerCreditForPayout(testDb, userId, 4000n)
    await syncWithdrawable(testDb, userId)
    const payout = await createPayoutRow(testDb, {
      userId,
      enrollmentId: enrollment.id,
      amountAgorot: 1800n,
    })

    const freshProcessingAt = new Date(Date.now() - 2 * 60 * 1000)
    await seedStuckProcessing(testDb, {
      payoutId: payout.id,
      userId,
      amountMinor: 1800n,
      processingAt: freshProcessingAt,
    })

    const result = await sweepStuckPayouts(testDb, 10)
    expect(result.reclaimed).toBe(0)

    const vesting = await testDb
      .select()
      .from(walletVesting)
      .where(eq(walletVesting.ownerId, userId))
    expect(vesting[0]!.withdrawableMinor).toBe(2200n)
    expect(vesting[0]!.maturedMinor).toBe(2200n)

    const payoutRow = await testDb
      .select()
      .from(affiliatePayoutsTable)
      .where(eq(affiliatePayoutsTable.id, payout.id))
    expect(payoutRow[0]!.status).toBe('processing')
  })

  it('status-guard blocks double-restore (row already moved off processing)', async () => {
    const { id: userId } = await createUser(testDb)
    const enrollment = await createEnrollment(testDb, userId)
    await seedOwnerCreditForPayout(testDb, userId, 6000n)
    await syncWithdrawable(testDb, userId)
    const payout = await createPayoutRow(testDb, {
      userId,
      enrollmentId: enrollment.id,
      amountAgorot: 2500n,
    })

    const oldProcessingAt = new Date(Date.now() - 15 * 60 * 1000)
    await seedStuckProcessing(testDb, {
      payoutId: payout.id,
      userId,
      amountMinor: 2500n,
      processingAt: oldProcessingAt,
    })

    await testDb
      .update(affiliatePayoutsTable)
      .set({ status: 'paid', paidAt: new Date() })
      .where(eq(affiliatePayoutsTable.id, payout.id))

    const result = await sweepStuckPayouts(testDb, 10)
    expect(result.reclaimed).toBe(0)

    const vesting = await testDb
      .select()
      .from(walletVesting)
      .where(eq(walletVesting.ownerId, userId))
    expect(vesting[0]!.withdrawableMinor).toBe(3500n)
    expect(vesting[0]!.maturedMinor).toBe(3500n)

    const payoutRow = await testDb
      .select()
      .from(affiliatePayoutsTable)
      .where(eq(affiliatePayoutsTable.id, payout.id))
    expect(payoutRow[0]!.status).toBe('paid')
  })
})
