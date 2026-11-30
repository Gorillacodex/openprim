import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { drizzle } from 'drizzle-orm/node-postgres'
import { eq, sql } from 'drizzle-orm'
import { withTransactionIdentity } from '@platform-modules/db'
import { cartReduce } from '@platform-modules/commerce-cart'
import { createDbCartStore, pushSchema, cart, cartLine } from '@platform-modules/commerce-cart/store-db'
import { getOwnedCart, mutateOwnedCart, pushOwnedCartSchema, ownedCartSchema, ownedCartOperation } from '@platform-modules/commerce-cart/ownership'
import { startNativeProofDatabase } from '../../../tools/native-financial-proof-db.mjs'

const harness = await startNativeProofDatabase(ownedCartSchema, async db => { await pushSchema(db); await pushOwnedCartSchema(db) })
const { db, pool } = harness
const scope = { ownerRef: 'native-customer', scopeKey: 'market-a', currency: 'USD' }
const action = { type: 'addLine', variantId: crypto.randomUUID(), qty: 1, price: { amount: 101n, currency: 'USD', priceMode: 'exclusive' }, vendorId: 'seller-a' }
let races = 0
async function contend(firstOperation, secondOperation) {
  const firstClient = await pool.connect(), secondClient = await pool.connect()
  let release, ready
  const held = new Promise(resolve => { release = resolve })
  const entered = new Promise(resolve => { ready = resolve })
  const firstDb = withTransactionIdentity(drizzle(firstClient, { schema: ownedCartSchema }))
  const secondDb = withTransactionIdentity(drizzle(secondClient, { schema: ownedCartSchema }))
  let one, two
  try {
    const firstPid = (await firstClient.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
    const secondPid = (await secondClient.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
    assert.notEqual(firstPid, secondPid)
    one = firstDb.transaction(async tx => {
      const result = await firstOperation(tx)
      ready()
      await held
      return result
    }).then(value => ({ ok: true, value }), error => { ready(); return { ok: false, error } })
    await entered
    two = secondDb.transaction(secondOperation).then(value => ({ ok: true, value }), error => ({ ok: false, error }))
    const deadline = performance.now() + 5000
    let waiting = false
    while (performance.now() < deadline) {
      const result = await pool.query('SELECT $1::integer=ANY(pg_blocking_pids($2::integer)) AS blocked', [firstPid, secondPid])
      if (result.rows[0].blocked) { waiting = true; break }
      await delay(10)
    }
    assert.ok(waiting, 'Both native transactions must actually contend on their common owned-cart scope')
    release()
    const results = await Promise.all([one, two])
    races++
    return results
  } finally {
    release()
    await Promise.allSettled([one, two].filter(Boolean))
    firstClient.release(); secondClient.release()
  }
}
const change = (operationId, expectedRevision, input = action) => ({ operationId, expectedRevision, action: input })
try {
  assert.equal(await db.transaction(tx => getOwnedCart(tx, scope)), null)
  assert.equal((await db.select().from(cart)).length, 0)
  const initial = change('first', 0)
  const created = await contend(tx => mutateOwnedCart(tx, scope, initial), tx => mutateOwnedCart(tx, scope, initial))
  assert.ok(created.every(result => result.ok), created.find(result => !result.ok)?.error)
  assert.deepEqual(created[0].value, created[1].value)
  const first = created[0].value
  assert.equal(first.revision, 1)
  assert.equal(first.cart.subtotal, 101n)
  assert.equal((await db.select().from(ownedCartOperation)).length, 1)
  const update = { type: 'setQty', lineId: first.cart.lines[0].lineId, qty: 4 }
  const changed = await contend(tx => mutateOwnedCart(tx, scope, change('winning', 1, update)),
    tx => mutateOwnedCart(tx, scope, change('stale', 1, { ...update, qty: 9 })))
  assert.equal(changed[0].ok, true)
  assert.equal(changed[1].ok, false)
  assert.equal(changed[1].error.code, 'OWNED_CART_CONFLICT')
  assert.deepEqual(changed[0].value.cart, cartReduce(first.cart, update))
  assert.deepEqual(await db.transaction(tx => mutateOwnedCart(tx, scope, initial)), changed[0].value)
  const read = await contend(tx => mutateOwnedCart(tx, scope, change('next', 2)), tx => getOwnedCart(tx, scope))
  assert.ok(read.every(result => result.ok), read.find(result => !result.ok)?.error)
  assert.deepEqual(read[0].value, read[1].value)
  assert.equal(read[1].value.cart.subtotal, 505n)
  const replay = await contend(tx => mutateOwnedCart(tx, scope, initial), tx => mutateOwnedCart(tx, scope, initial))
  assert.ok(replay.every(result => result.ok), replay.find(result => !result.ok)?.error)
  assert.deepEqual(replay[0].value, read[1].value)
  assert.deepEqual(replay[0].value, replay[1].value)
  assert.equal((await db.select().from(ownedCartOperation)).length, 3)
  assert.equal(await db.transaction(tx => getOwnedCart(tx, { ...scope, ownerRef: 'another-customer' })), null)
  assert.equal(await db.transaction(tx => getOwnedCart(tx, { ...scope, scopeKey: 'other-market' })), null)
  assert.deepEqual(await createDbCartStore(db).load(first.cart.id), read[1].value.cart)

  await db.execute(sql`CREATE FUNCTION reject_owned_marker() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture marker failure'; END $$`)
  await db.execute(sql`CREATE TRIGGER reject_owned_marker BEFORE INSERT ON owned_cart_operation FOR EACH ROW EXECUTE FUNCTION reject_owned_marker()`)
  try {
    await assert.rejects(db.transaction(async tx => {
      try { await mutateOwnedCart(tx, scope, change('broken', 3)) } catch { /* native root must reject a failed child */ }
    }))
    assert.deepEqual(await db.transaction(tx => getOwnedCart(tx, scope)), read[1].value)
    assert.equal((await db.select().from(ownedCartOperation)).length, 3)
  } finally {
    await db.execute(sql`DROP TRIGGER reject_owned_marker ON owned_cart_operation`)
    await db.execute(sql`DROP FUNCTION reject_owned_marker()`)
  }
  await pushOwnedCartSchema(db)
  assert.deepEqual(await db.transaction(tx => getOwnedCart(tx, scope)), read[1].value)
  await db.update(cartLine).set({ amount: -1n }).where(eq(cartLine.cartId, first.cart.id))
  await assert.rejects(db.transaction(tx => getOwnedCart(tx, scope)), error => error.code === 'OWNED_CART_INTEGRITY')
  assert.equal(races, 4)
  console.log('SMOKE PASS: owned carts public exports, four observed native PostgreSQL lock races, original reducer/store parity, source isolation and atomic failure recovery')
} finally { await harness.stop() }
