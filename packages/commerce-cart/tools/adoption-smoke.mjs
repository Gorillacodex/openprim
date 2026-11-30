import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { drizzle } from 'drizzle-orm/node-postgres'
import { withTransactionIdentity } from '@platform-modules/db'
import { pushSchema } from '@platform-modules/commerce-cart/store-db'
import { getOwnedCart, mutateOwnedCart, pushOwnedCartSchema } from '@platform-modules/commerce-cart/ownership'
import { adoptOwnedCart, pushCartAdoptionSchema, cartAdoptionSchema } from '@platform-modules/commerce-cart/ownership/adoption'
import { startNativeProofDatabase } from '../../../tools/native-financial-proof-db.mjs'

const harness = await startNativeProofDatabase(cartAdoptionSchema, async db => {
  await pushSchema(db); await pushOwnedCartSchema(db); await pushCartAdoptionSchema(db)
})
const { db, pool } = harness
const sku = crypto.randomUUID()
const scope = ownerRef => ({ ownerRef, scopeKey: 'us', currency: 'USD' })
const add = (qty = 1, amount = 123n) => ({ type: 'addLine', variantId: sku, qty,
  price: { amount, currency: 'USD', priceMode: 'exclusive' }, vendorId: 'seller' })
const mutate = (database, value, operationId, expectedRevision, action = add()) => database.transaction(tx =>
  mutateOwnedCart(tx, value, { operationId, expectedRevision, action }))
const read = value => db.transaction(tx => getOwnedCart(tx, value))
const adopt = (database, value) => database.transaction(tx => adoptOwnedCart(tx, value))
const input = (source, target, expectedSourceRevision = 1, expectedTargetRevision = 0) =>
  ({ source, target, expectedSourceRevision, expectedTargetRevision, operationId: 'original-adoption' })
let observed = 0
async function blocked(pids, blocker) {
  const deadline = performance.now() + 5000
  while (performance.now() < deadline) {
    const result = await pool.query(`WITH RECURSIVE waits(root,pid) AS (
      SELECT unnest($1::int[]),unnest($1::int[]) UNION SELECT root,unnest(pg_blocking_pids(pid)) FROM waits
    ) SELECT count(DISTINCT root)::integer AS count FROM waits WHERE pid=$2`, [pids, blocker])
    if (result.rows[0].count === pids.length) return
    await delay(10)
  }
  throw new Error('Owned cart adoption did not demonstrate actual independent PostgreSQL lock waits')
}
async function contend(cartIds, work) {
  const clients = [], pending = []
  let blocker, transaction = false
  try {
    blocker = await pool.connect(); clients.push(blocker)
    await blocker.query('BEGIN'); transaction = true
    await blocker.query('SELECT id FROM cart WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE', [cartIds])
    const blockerId = (await blocker.query('SELECT pg_backend_pid() AS pid')).rows[0].pid
    const ids = []
    for (const run of work) {
      const client = await pool.connect(); clients.push(client)
      ids.push((await client.query('SELECT pg_backend_pid() AS pid')).rows[0].pid)
      pending.push(run(withTransactionIdentity(drizzle(client, { schema: cartAdoptionSchema })))
        .then(value => ({ ok: true, value }), error => ({ ok: false, error })))
    }
    assert.equal(new Set([blockerId, ...ids]).size, clients.length)
    await blocked(ids, blockerId)
    await blocker.query('COMMIT'); transaction = false
    const results = await Promise.all(pending)
    observed++
    return results
  } finally {
    if (transaction) await blocker.query('ROLLBACK')
    await Promise.allSettled(pending)
    for (const client of clients) client.release()
  }
}
function oneWinner(results) {
  assert.equal(results.filter(result => result.ok).length, 1)
  assert.equal(results.find(result => !result.ok).error.code, 'OWNED_CART_CONFLICT')
  return results.findIndex(result => result.ok)
}
try {
  {
    const guest = scope('duplicate-guest'), buyer = scope('duplicate-buyer')
    const source = await mutate(db, guest, 'guest', 0, add(2))
    const request = input(guest, buyer)
    const result = await contend([source.cart.id], [q => adopt(q, request), q => adopt(q, request)])
    assert.ok(result.every(item => item.ok), result.find(item => !item.ok)?.error)
    assert.deepEqual(result[0].value, result[1].value)
    assert.equal(result[0].value.cart.lines[0].qty, 2)
    assert.equal(result[0].value.revision, 1)
    assert.equal((await read(guest)).revision, 2)
    assert.equal((await read(guest)).cart.lines.length, 0)
    assert.equal((await pool.query('SELECT count(*)::integer AS n FROM cart_adoption WHERE source_owner_ref=$1', [guest.ownerRef])).rows[0].n, 1)
  }
  {
    const guest = scope('shared-guest'), first = scope('competing-first'), second = scope('competing-second')
    const source = await mutate(db, guest, 'guest', 0)
    const results = await contend([source.cart.id], [q => adopt(q, input(guest, first)), q => adopt(q, input(guest, second))])
    const winner = oneWinner(results)
    assert.equal((await read(guest)).cart.lines.length, 0)
    assert.equal((await read(winner === 0 ? first : second)).cart.lines[0].qty, 1)
    assert.equal(await read(winner === 0 ? second : first), null)
  }
  {
    const guest = scope('mutated-guest'), buyer = scope('mutation-buyer')
    const source = await mutate(db, guest, 'guest', 0)
    const results = await contend([source.cart.id], [q => adopt(q, input(guest, buyer)), q => mutate(q, guest, 'new-edit', 1)])
    const winner = oneWinner(results)
    assert.equal((await read(guest)).revision, 2)
    if (winner === 0) {
      assert.equal((await read(guest)).cart.lines.length, 0)
      assert.equal((await read(buyer)).cart.lines[0].qty, 1)
    } else {
      assert.equal((await read(guest)).cart.lines[0].qty, 2)
      assert.equal(await read(buyer), null)
    }
  }
  {
    const guest = scope('target-guest'), buyer = scope('target-buyer')
    const source = await mutate(db, guest, 'guest', 0), target = await mutate(db, buyer, 'buyer', 0, add(2, 200n))
    const results = await contend([target.cart.id], [q => adopt(q, input(guest, buyer, 1, 1)), q => mutate(q, buyer, 'new-edit', 1, add(3, 200n))])
    const winner = oneWinner(results)
    const final = await read(buyer)
    assert.equal(final.revision, 2)
    assert.equal(final.cart.lines[0].qty, winner === 0 ? 3 : 5)
    assert.equal(final.cart.lines[0].price.amount, 200n)
    assert.equal((await read(guest)).revision, winner === 0 ? 2 : 1)
    if (winner !== 0) assert.deepEqual(await read(guest), source)
  }
  {
    const first = scope('opposing-a'), second = scope('opposing-b')
    const left = await mutate(db, first, 'first', 0), right = await mutate(db, second, 'second', 0, add(2))
    const results = await contend([left.cart.id, right.cart.id], [q => adopt(q, input(first, second, 1, 1)), q => adopt(q, input(second, first, 1, 1))])
    const winner = oneWinner(results)
    assert.equal((await read(winner === 0 ? second : first)).cart.lines[0].qty, 3)
    assert.equal((await read(winner === 0 ? first : second)).cart.lines.length, 0)
  }
  {
    const guest = scope('rollback-guest'), buyer = scope('rollback-buyer'), request = input(guest, buyer)
    const source = await mutate(db, guest, 'guest', 0)
    await pool.query("CREATE FUNCTION reject_adoption_proof() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'private native fixture'; END $$")
    await pool.query('CREATE TRIGGER reject_adoption_proof BEFORE INSERT ON cart_adoption FOR EACH ROW EXECUTE FUNCTION reject_adoption_proof()')
    try {
      await assert.rejects(adopt(db, request), error => error.code === 'OWNED_CART_INTEGRITY')
      assert.deepEqual(await read(guest), source)
      assert.equal(await read(buyer), null)
    } finally {
      await pool.query('DROP TRIGGER reject_adoption_proof ON cart_adoption'); await pool.query('DROP FUNCTION reject_adoption_proof()')
    }
    const adopted = await adopt(db, request)
    const later = await mutate(db, guest, 'after', 2, add(4))
    assert.deepEqual(await adopt(db, request), adopted)
    assert.deepEqual(await read(guest), later)
  }
  {
    const guest = scope('absent-guest'), buyer = scope('absent-buyer'), request = input(guest, buyer, 0, 0)
    assert.equal(await adopt(db, request), null)
    const later = await mutate(db, guest, 'after-noop', 0)
    assert.equal(await adopt(db, request), null)
    assert.deepEqual(await read(guest), later)
    await pushCartAdoptionSchema(db)
    assert.equal(await adopt(db, request), null)
  }
  assert.equal(observed, 5)
  console.log('SMOKE PASS: owned cart adoption public exports, five observed independent PostgreSQL interleavings, original reducer/store quantities and prices, durable no-op/current replay and full source-target rollback')
} finally { await harness.stop() }
