import { eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { debit } from './debit.js'
import { InsufficientBalanceError } from './errors.js'
import { startPg } from './pg-harness.js'
import { countLedgerRows, seedSubscriptionBalance, subscriptions } from './test-fixture.js'

let pg: Awaited<ReturnType<typeof startPg>>
beforeAll(async () => { pg = await startPg() })
afterAll(async () => { await pg?.stop() })
beforeEach(async () => { await pg.pool.query('TRUNCATE subscriptions, ledger_entries CASCADE') })

const target = (...tenantIds: string[]) => ({
  kind: 'column' as const,
  table: subscriptions,
  where: tenantIds.length === 1 ? eq(subscriptions.tenantId, tenantIds[0]!) : inArray(subscriptions.tenantId, tenantIds),
  balanceColumn: subscriptions.creditBalance,
})

const outcome = (work: Promise<unknown>) => work.then(
  () => 'charged',
  (error: unknown) => error instanceof InsufficientBalanceError ? 'insufficient' : (error as Error).message,
)

const charge = (key: string, on: ReturnType<typeof target>, amount: bigint) =>
  outcome(pg.db.transaction((tx) => debit(tx, { key, target: on, amount, reason: 'reserve' })))

const untilOneWaits = () => vi.waitFor(async () => {
  const waiting = await pg.pool.query("SELECT pid FROM pg_stat_activity WHERE wait_event_type = 'Lock'")
  expect(waiting.rows).toHaveLength(1)
}, { timeout: 30_000 })

async function balances() {
  const rows = await pg.db.select().from(subscriptions).orderBy(subscriptions.tenantId)
  return rows.map((row) => row.creditBalance)
}

describe('debits of a column target at the same time', () => {
  it('charge one row until its balance is used up', async () => {
    await seedSubscriptionBalance(pg.db, 'tenant-1', 100n)
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => charge(`parallel-${i}`, target('tenant-1'), 10n)))
    expect(results.filter((result) => result === 'charged')).toHaveLength(10)
    expect(results.filter((result) => result === 'insufficient')).toHaveLength(10)
    expect(await balances()).toEqual([0n])
    expect(await countLedgerRows(pg.db)).toBe(10)
  })

  it('charge nothing when the target matches two rows and one has enough balance', async () => {
    await seedSubscriptionBalance(pg.db, 'tenant-1', 100n)
    await seedSubscriptionBalance(pg.db, 'tenant-2', 5n)
    const both = target('tenant-1', 'tenant-2')
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => charge(`several-${i}`, both, 10n)))
    expect(new Set(results)).toEqual(new Set(['debit: the column target matches more than one row']))
    expect(await balances()).toEqual([100n, 5n])
    expect(await countLedgerRows(pg.db)).toBe(0)
  })

  it('check the balance again after waiting for the row', async () => {
    await seedSubscriptionBalance(pg.db, 'tenant-1', 100n)
    let commit!: () => void
    const held = new Promise<void>((resolve) => { commit = resolve })
    let charged!: () => void
    const firstCharged = new Promise<void>((resolve) => { charged = resolve })
    const first = outcome(pg.db.transaction(async (tx) => {
      await debit(tx, { key: 'first', target: target('tenant-1'), amount: 70n, reason: 'reserve' })
      charged()
      await held
    }))
    await firstCharged
    const second = charge('second', target('tenant-1'), 70n)
    await untilOneWaits()
    commit()
    expect(await Promise.all([first, second])).toEqual(['charged', 'insufficient'])
    expect(await balances()).toEqual([30n])
    expect(await countLedgerRows(pg.db)).toBe(1)
  })

  it('charge one row when a second one is inserted while the debit waits', async () => {
    await seedSubscriptionBalance(pg.db, 'tenant-1', 100n)
    const both = target('tenant-1', 'tenant-2')
    const other = await pg.pool.connect()
    try {
      await other.query('BEGIN')
      await other.query("INSERT INTO subscriptions (tenant_id, credit_balance) VALUES ('tenant-2', 50)")
      await other.query("UPDATE subscriptions SET credit_balance = 90 WHERE tenant_id = 'tenant-1'")
      const waiting = charge('while-inserting', both, 10n)
      await untilOneWaits()
      await other.query('COMMIT')
      expect(await waiting).toBe('charged')
    } finally {
      other.release(true)
    }
    expect(await balances()).toEqual([80n, 50n])
    expect(await countLedgerRows(pg.db)).toBe(1)

    expect(await charge('after-inserting', both, 10n)).toBe('debit: the column target matches more than one row')
    expect(await balances()).toEqual([80n, 50n])
  })
})
