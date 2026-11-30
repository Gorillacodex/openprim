import { afterEach, describe, expect, it } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { withTransactionIdentity } from '@platform-modules/db'
import { walletVesting, ledgerEntryVesting } from '@platform-modules/ledger/vesting'
import { makeTestDb, closeTestDb } from './test/pglite-db.js'
import { createUser } from './test/fixtures.js'
import { accrueCommission } from './accrual.js'
import { debitPayoutInTx } from './payout.js'
import { affiliateEnrollmentsTable, affiliatePayoutsTable, affiliatePayoutTransfersTable } from './schema.js'
import * as payouts from './payouts.js'

afterEach(closeTestDb)

describe('reviewed payout source migration', () => {
  it.each(['postgres', 'drizzle'])('preserves populated original intents and unrelated FKs (%s constraint name)', async style => {
    const db = withTransactionIdentity(await makeTestDb({ legacyPayoutSchema: true }))
    if (style === 'drizzle') {
      await db.execute(sql`ALTER TABLE affiliate_payouts RENAME CONSTRAINT affiliate_payouts_ledger_entry_id_fkey TO affiliate_payouts_ledger_entry_id_affiliate_entries_entry_id_fk`)
    }
    await db.execute(sql`ALTER TABLE affiliate_payouts ADD CONSTRAINT payout_actual_journal_fk FOREIGN KEY (ledger_entry_id) REFERENCES ledger_entries(id)`)
    const ownerId = (await createUser(db)).id
    const enrollmentId = crypto.randomUUID()
    const payoutId = crypto.randomUUID()
    await db.insert(affiliateEnrollmentsTable).values({ id: enrollmentId, userId: ownerId, status: 'active', tosAcceptedAt: new Date(), tosVersion: 'migration-test' })
    await db.transaction(tx => accrueCommission(tx, { userId: ownerId, amountMinor: 1000n, entryType: 'affiliate_commission', sourceType: 'purchase', sourceId: 'migration-sale', matureAt: new Date(0) }))
    await db.update(ledgerEntryVesting).set({ sweptAt: new Date(), withdrawableAt: new Date(0) })
    await db.update(walletVesting).set({ withdrawableMinor: 1000n }).where(eq(walletVesting.ownerId, ownerId))
    // Use original SQL shape: the new source columns deliberately do not exist yet.
    await db.execute(sql`INSERT INTO affiliate_payouts(id,user_id,enrollment_id,amount_agorot,status,idempotency_key) VALUES (${payoutId}::uuid,${ownerId}::uuid,${enrollmentId}::uuid,1000,'requested',${payoutId})`)
    await db.insert(affiliatePayoutTransfersTable).values({ payoutId, provider: 'test-rail', currency: 'USD', recipientKind: 'email', recipientId: 'member@example.test' })
    const ledgerEntryId = await db.transaction(tx => debitPayoutInTx(tx, ownerId, payoutId, 1000n))
    await payouts.migrateReviewedPayoutFunding(db)
    await payouts.migrateReviewedPayoutFunding(db)
    const [row] = await db.select().from(affiliatePayoutsTable).where(eq(affiliatePayoutsTable.id, payoutId))
    expect(row).toMatchObject({ userId: ownerId, enrollmentId, ledgerEntryId, amountAgorot: 1000n, status: 'requested', fundingAccountId: null, fundingOwnerRef: null })
    const constraints = await db.execute(sql`SELECT conname FROM pg_constraint WHERE conrelid = 'affiliate_payouts'::regclass AND contype = 'f'`)
    expect(JSON.stringify(constraints)).toContain('payout_actual_journal_fk')
    expect(JSON.stringify(constraints)).not.toContain('affiliate_entries_entry_id_fk')
    expect(JSON.stringify(constraints)).not.toContain('affiliate_payouts_ledger_entry_id_fkey')
    const result = await payouts.cancelReviewedPayout(db, { payoutId, funding: { kind: 'affiliate', ownerId, enrollmentId } })
    expect(result.state).toBe('cancelled')
    const [wallet] = await db.select().from(walletVesting).where(eq(walletVesting.ownerId, ownerId))
    expect(wallet?.maturedMinor).toBe(1000n)
    // Metadata registration alone did not force a legacy database to create account tables.
    const accountTable = await db.execute(sql`SELECT to_regclass('ledger_account')::text AS name`)
    expect(JSON.stringify(accountTable)).toContain('"name":null')
  })

  it('enforces exactly one complete source tuple at the database boundary', async () => {
    const db = await makeTestDb({ legacyPayoutSchema: true })
    await payouts.migrateReviewedPayoutFunding(db)
    const base = { id: crypto.randomUUID(), amountAgorot: 100n, status: 'requested' as const, idempotencyKey: crypto.randomUUID() }
    await expect(db.insert(affiliatePayoutsTable).values(base)).rejects.toThrow()
    await expect(db.insert(affiliatePayoutsTable).values({ ...base, fundingAccountId: crypto.randomUUID() })).rejects.toThrow()
    await expect(db.insert(affiliatePayoutsTable).values({ ...base, fundingAccountId: crypto.randomUUID(), fundingOwnerRef: 'seller', userId: crypto.randomUUID() })).rejects.toThrow()
    await db.insert(affiliatePayoutsTable).values({ ...base, fundingAccountId: crypto.randomUUID(), fundingOwnerRef: 'seller' })
    expect(await db.select().from(affiliatePayoutsTable)).toHaveLength(1)
  })

  it('reports missing prerequisite schema with a typed non-sensitive migration error', async () => {
    const db = await makeTestDb({ legacyPayoutSchema: true })
    await db.execute(sql`DROP TABLE affiliate_payout_transfers`)
    await db.execute(sql`DROP TABLE affiliate_payouts`)
    await expect(payouts.migrateReviewedPayoutFunding(db)).rejects.toMatchObject({ code: 'PAYOUT_FUNDING_MIGRATION', name: 'PayoutFundingMigrationError' })
    expect(payouts.isPayoutFundingMigrationError({ name: 'PayoutFundingMigrationError', code: 'PAYOUT_FUNDING_MIGRATION' })).toBe(true)
    expect(payouts.isPayoutFundingMigrationError(new Error('unrelated'))).toBe(false)
  })
})
