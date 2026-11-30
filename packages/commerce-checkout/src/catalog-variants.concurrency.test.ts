import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { getProductById, product, setVariantPrices } from '@platform-modules/commerce-catalog'
import { replaceProductVariants, type VariantInput } from '@platform-modules/commerce-catalog/variants'
import { startPg } from './pg-harness.js'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

// Independent consumer of the BUILT catalog entrypoint, using two real PostgreSQL transactions.
describe('catalog variant concurrency across connections', () => {
  let pg: Awaited<ReturnType<typeof startPg>>
  beforeAll(async () => { pg = await startPg() }, 120_000)
  afterAll(async () => { await pg?.stop() }, 30_000)
  const item = (sku: string, amount = 1000n): VariantInput => ({ sku, status: 'active', attributes: {},
    prices: [{ currency: 'USD', amount, priceMode: 'exclusive' }] })
  async function create() {
    const [row] = await pg.db.insert(product).values({ kind: 'physical', slug: `race-${crypto.randomUUID()}`, title: 'Race' }).returning()
    if (!row) throw new Error('fixture product not created')
    return row.id
  }
  async function waitForBlock(pid: number, blocker: number) {
    await vi.waitFor(async () => {
      const result = await pg.pool.query<{ blockers: number[] }>('SELECT pg_blocking_pids($1) AS blockers', [pid])
      expect(result.rows[0]?.blockers).toContain(blocker)
    }, { timeout: 5000, interval: 10 })
  }

  it('competing complete snapshots wait on the parent and retain a complete final winner', async () => {
    const id = await create()
    const locked = deferred(), release = deferred(), secondStarted = deferred()
    let firstPid = 0, secondPid = 0
    const first = pg.db.transaction(async tx => {
      const rows = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`)
      firstPid = rows[0]!.pid
      const result = await replaceProductVariants(tx, { productId: id, variants: [item('A'), item('B')] })
      locked.resolve()
      await release.promise
      return result
    })
    let second: Promise<Awaited<typeof first>> | undefined
    try {
      await locked.promise
      const job = pg.db.transaction(async tx => {
        const rows = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`)
        secondPid = rows[0]!.pid
        secondStarted.resolve()
        return replaceProductVariants(tx, { productId: id, variants: [item('A', 2500n), item('C', 3500n)] })
      })
      second = job
      await secondStarted.promise
      await waitForBlock(secondPid, firstPid)
      expect(firstPid).not.toBe(secondPid)
      release.resolve()
      const [one, two] = await Promise.all([first, job])
      expect(two.find(v => v.sku === 'A')?.id).toBe(one.find(v => v.sku === 'A')?.id)
      expect(two.map(v => [v.sku, v.status, v.prices[0]?.amount]))
        .toEqual([['A', 'active', 2500n], ['B', 'archived', 1000n], ['C', 'active', 3500n]])
      expect((await getProductById(pg.db, id, { audience: 'admin' }))?.variants).toEqual(two)
    } finally { release.resolve(); await Promise.allSettled([first, ...(second ? [second] : [])]) }
  })

  it('price replacement shares the parent lock and copies input before waiting', async () => {
    const id = await create()
    const [v] = await pg.db.transaction(tx => replaceProductVariants(tx, { productId: id, variants: [item('A')] }))
    const locked = deferred(), release = deferred(), secondStarted = deferred()
    let firstPid = 0, secondPid = 0
    const first = pg.db.transaction(async tx => {
      const rows = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`)
      firstPid = rows[0]!.pid
      await tx.select().from(product).where(eq(product.id, id)).for('update')
      locked.resolve(); await release.promise
    })
    let second: Promise<void> | undefined
    try {
      await locked.promise
      const prices = item('A', 3000n).prices
      second = pg.db.transaction(async tx => {
        const rows = await tx.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`)
        secondPid = rows[0]!.pid
        const pending = setVariantPrices(tx, v!.id, prices)
        prices[0]!.amount = 9000n
        secondStarted.resolve()
        await pending
      })
      await secondStarted.promise
      await waitForBlock(secondPid, firstPid)
      release.resolve(); await Promise.all([first, second])
      expect((await getProductById(pg.db, id, { audience: 'admin' }))?.variants[0]?.prices[0]?.amount).toBe(3000n)
    } finally { release.resolve(); await Promise.allSettled([first, ...(second ? [second] : [])]) }
  })
})
