import assert from 'node:assert/strict'
import { createElement, StrictMode } from 'react'
import { renderToString } from 'react-dom/server'
import { getOwnedCart, mutateOwnedCart, pushOwnedCartSchema, ownedCartSchema } from '@platform-modules/commerce-cart/ownership'
import { pushSchema } from '@platform-modules/commerce-cart/store-db'
import { OwnedCartProvider, useOwnedCart, reviveOwnedCart } from '@platform-modules/commerce-cart-react/ownership'
import { startNativeProofDatabase } from '../../../tools/native-financial-proof-db.mjs'

const harness = await startNativeProofDatabase(ownedCartSchema, async db => { await pushSchema(db); await pushOwnedCartSchema(db) })
const { db, pool } = harness
const scope = { ownerRef: 'native-browser-owner', scopeKey: 'explicit-us-market', currency: 'USD' }
const wire = value => JSON.parse(JSON.stringify(value, (_key, item) => typeof item === 'bigint' ? item.toString() : item))
let reads = 0, writes = 0, loseNext = true
const client = {
  async read() { reads++; return wire(await db.transaction(tx => getOwnedCart(tx, scope))) },
  async mutate(input) {
    writes++
    const saved = await db.transaction(tx => mutateOwnedCart(tx, scope, input))
    if (loseNext) { loseNext = false; throw new Error('Fixture lost original response after commit') }
    return wire(saved)
  },
}
function View() {
  const state = useOwnedCart()
  return createElement('section', { 'aria-label': 'Native owned cart' },
    createElement('output', { 'aria-label': 'Original minor units' }, state.data?.cart.subtotal.toString() ?? 'absent'),
    createElement('button', { disabled: !state.canMutate }, 'Update cart'))
}
function render(value, selectedScope = scope) {
  return renderToString(createElement(StrictMode, null,
    createElement(OwnedCartProvider, { client, scope: selectedScope, initialData: value }, createElement(View))))
}
try {
  assert.equal(await db.transaction(tx => getOwnedCart(tx, scope)), null)
  assert.match(render(null), /absent/)
  const first = await db.transaction(tx => mutateOwnedCart(tx, scope, { operationId: 'seed', expectedRevision: 0,
    action: { type: 'addLine', variantId: crypto.randomUUID(), qty: 1,
      price: { amount: 101n, currency: 'USD', priceMode: 'exclusive' }, vendorId: 'native-seller' } }))
  assert.deepEqual(reviveOwnedCart(wire(first)), first)
  assert.match(render(first), /101/)
  assert.equal(reads, 0); assert.equal(writes, 0)
  const original = { operationId: 'lost-original', expectedRevision: 1,
    action: { type: 'setQty', lineId: first.cart.lines[0].lineId, qty: 4 } }
  await assert.rejects(client.mutate(structuredClone(original)), /Fixture lost/)
  const saved = reviveOwnedCart(await client.read())
  assert.equal(saved.revision, 2); assert.equal(saved.cart.subtotal, 404n)
  await db.transaction(tx => mutateOwnedCart(tx, scope, { operationId: 'other-tab', expectedRevision: 2,
    action: { type: 'setQty', lineId: first.cart.lines[0].lineId, qty: 5 } }))
  const latest = reviveOwnedCart(await client.read())
  const replay = reviveOwnedCart(await client.mutate(structuredClone(original)))
  assert.deepEqual(replay, latest)
  assert.equal(replay.revision, 3); assert.equal(replay.cart.subtotal, 505n)
  assert.equal((await pool.query('SELECT count(*)::integer AS total FROM owned_cart_operation')).rows[0].total, 3)
  const before = { reads, writes }
  assert.match(render(replay), /505/)
  assert.deepEqual({ reads, writes }, before)
  assert.throws(() => render(replay, { ...scope, ownerRef: 'foreign-owner' }), error => error.code === 'OWNED_CART_BINDING_INVALID_WIRE')
  assert.equal(await db.transaction(tx => getOwnedCart(tx, { ...scope, ownerRef: 'foreign-owner' })), null)
  console.log('SMOKE PASS: owned-cart browser public exports, real PostgreSQL original-operation recovery after a newer revision, exact native money revival and side-effect-free scoped SSR')
} finally { await harness.stop() }
