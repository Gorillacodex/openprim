import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { debitWithRead } from './debit-with-read.js'
import { ledgerEntries, walletBalances } from './schema.js'
import { createTestDb } from './test-fixture.js'

describe('explicit currency at the guarded debit boundary', () => {
  it('secaudit-account-debit-currency: carries supplied currency into the actual journal', async () => {
    const db = await createTestDb()
    await db.insert(walletBalances).values({ ownerId: 'pool', balance: 100n })
    const input = {
      key: 'currency-proof', reason: 'purchase', currency: 'EUR',
      lock: { table: walletBalances, where: eq(walletBalances.ownerId, 'pool') },
    }
    const result = await db.transaction(tx => debitWithRead(tx, input, () => ({
      delta: -25n,
      apply: async q => { await q.update(walletBalances).set({ balance: 75n }).where(eq(walletBalances.ownerId, 'pool')) },
    })))
    const [row] = await db.select().from(ledgerEntries).where(eq(ledgerEntries.id, result.id!))
    expect(row?.currency).toBe('EUR')
    expect(row?.delta).toBe(-25n)
  })
})
