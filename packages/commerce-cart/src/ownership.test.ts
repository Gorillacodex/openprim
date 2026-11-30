import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { createPgliteClient } from '@platform-modules/db/pglite'
import { isTransactionCapabilityError, type PostgresTransaction } from '@platform-modules/db'
import { cartReduce, isCartValidationError, isMixedCurrencyError, type CartAction } from './index.js'
import { createDbCartStore, pushSchema, cart, cartLine } from './store-db/index.js'
import { getOwnedCart, mutateOwnedCart, pushOwnedCartSchema, ownedCartSchema, ownedCart, ownedCartOperation,
  OwnedCartError, isOwnedCartError } from './ownership.js'

let db: ReturnType<typeof createPgliteClient<typeof ownedCartSchema>>
const scope = { ownerRef: 'customer-a', scopeKey: 'market-us', currency: 'USD' }
const SKU = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const add = (qty = 1): CartAction => ({ type: 'addLine', variantId: SKU, qty,
  price: { amount: 123n, currency: 'USD', priceMode: 'exclusive' }, vendorId: 'seller-a' })
const mutate = (operationId: string, expectedRevision: number, action = add()) =>
  db.transaction(tx => mutateOwnedCart(tx, scope, { operationId, expectedRevision, action }))
beforeAll(async () => { db = createPgliteClient({ schema: ownedCartSchema }); await pushSchema(db); await pushOwnedCartSchema(db) })
beforeEach(async () => { await db.execute(sql`TRUNCATE owned_cart_operation, owned_cart, cart_line, cart CASCADE`) })
afterAll(async () => { await db?.$client.close() })

describe('native owned carts', () => {
  it('does not create a cart while reading an absent owner scope', async () => {
    expect(await db.transaction(tx => getOwnedCart(tx, scope))).toBeNull()
    expect(await db.select().from(cart)).toHaveLength(0)
    expect(await db.select().from(ownedCart)).toHaveLength(0)
  })
  it('uses the original reducer/store and retains actual owner, scope, currency and revision', async () => {
    const first = await mutate('first', 0)
    expect(first).toMatchObject({ ...scope, revision: 1, cart: { currency: 'USD', subtotal: 123n, lines: [{ variantId: SKU, qty: 1 }] } })
    expect(await db.transaction(tx => getOwnedCart(tx, scope))).toEqual(first)
    const action: CartAction = { type: 'setQty', lineId: first.cart.lines[0]!.lineId, qty: 3 }
    const next = await mutate('quantity', 1, action)
    expect(next.cart).toEqual(cartReduce(first.cart, action))
    expect(next.revision).toBe(2)
    expect(await createDbCartStore(db).load(first.cart.id)).toEqual(next.cart)
    expect(await db.select().from(ownedCartOperation)).toHaveLength(2)
  })
  it('replays one original action without adding again and returns current authoritative state after later changes', async () => {
    const first = await mutate('first', 0, add(2))
    expect(await mutate('first', 0, add(2))).toEqual(first)
    const second = await mutate('second', 1, { type: 'setQty', lineId: first.cart.lines[0]!.lineId, qty: 5 })
    expect(await mutate('first', 0, add(2))).toEqual(second)
    expect(second.cart.subtotal).toBe(615n)
    await expect(mutate('first', 0, add(3))).rejects.toMatchObject({ code: 'OWNED_CART_CONFLICT' })
    await expect(mutate('stale', 0, add())).rejects.toMatchObject({ code: 'OWNED_CART_CONFLICT' })
    expect(await db.select().from(ownedCartOperation)).toHaveLength(2)
  })
  it('keeps different owners and market scopes separate and cannot update another owner line', async () => {
    const original = await mutate('one', 0)
    const foreign = { ...scope, ownerRef: 'customer-b' }
    expect(await db.transaction(tx => getOwnedCart(tx, foreign))).toBeNull()
    await expect(db.transaction(tx => mutateOwnedCart(tx, foreign, { operationId: 'foreign', expectedRevision: 0,
      action: { type: 'setQty', lineId: original.cart.lines[0]!.lineId, qty: 9 } }))).rejects.toSatisfy(isCartValidationError)
    expect(await db.transaction(tx => getOwnedCart(tx, foreign))).toBeNull()
    const another = await db.transaction(tx => mutateOwnedCart(tx, { ...scope, scopeKey: 'market-alt' }, { operationId: 'one', expectedRevision: 0, action: add() }))
    expect(another.cart.id).not.toBe(original.cart.id)
    await expect(db.transaction(tx => getOwnedCart(tx, { ...scope, currency: 'EUR' }))).rejects.toMatchObject({ code: 'OWNED_CART_CONFLICT' })
  })
  it('captures all caller fields before hashing or awaiting locks', async () => {
    const mutableScope = { ...scope }, action = add(), input = { operationId: 'captured', expectedRevision: 0, action }
    const value = await db.transaction(tx => {
      const result = mutateOwnedCart(tx, mutableScope, input)
      mutableScope.ownerRef = 'customer-b'; input.operationId = 'changed'
      if (action.type === 'addLine') { action.qty = 100; action.price.amount = 999n }
      return result
    })
    expect(value.ownerRef).toBe(scope.ownerRef)
    expect(value.cart.subtotal).toBe(123n)
    expect(await mutate('captured', 0, add())).toEqual(value)
  })
  it('preserves native empty-cart semantics while retaining the explicit scope currency', async () => {
    const first = await mutate('add', 0)
    const empty = await mutate('clear', 1, { type: 'clear' })
    expect(empty).toMatchObject({ currency: 'USD', revision: 2, cart: { id: first.cart.id, currency: '', subtotal: 0n, lines: [] } })
    expect(await mutate('clear', 1, { type: 'clear' })).toEqual(empty)
    expect((await mutate('again', 2)).cart.id).toBe(first.cart.id)
  })
  it('keeps mixed-currency failure native and refuses unsafe/unknown action data before writes', async () => {
    const initial = await mutate('first', 0)
    const other: CartAction = { type: 'addLine', variantId: crypto.randomUUID(), qty: 1,
      price: { amount: 1n, currency: 'EUR', priceMode: 'inclusive' } }
    await expect(mutate('wrong-currency', 1, other)).rejects.toSatisfy(isMixedCurrencyError)
    const malformed = [
      { operationId: '', expectedRevision: 1, action: add() }, { operationId: 'huge-revision', expectedRevision: 2147483647, action: add() },
      { operationId: 'unsafe-price', expectedRevision: 1, action: { type: 'addLine', variantId: SKU, qty: 1, price: { amount: 1, currency: 'USD', priceMode: 'exclusive' } } },
      { operationId: 'extra', expectedRevision: 1, action: { type: 'clear', isAdmin: true } },
    ]
    for (const input of malformed) await expect(db.transaction(tx => mutateOwnedCart(tx, scope, input as Parameters<typeof mutateOwnedCart>[2]))).rejects.toMatchObject({ code: 'OWNED_CART_INVALID_INPUT' })
    expect(await db.transaction(tx => getOwnedCart(tx, scope))).toEqual(initial)
  })
  it('rejects accessor, prototype and first-action foreign currency inputs without source effects', async () => {
    let invoked = 0
    const accessor = Object.defineProperty({ ...scope }, 'ownerRef', { enumerable: true, get() { invoked++; return 'other' } })
    await expect(db.transaction(tx => getOwnedCart(tx, accessor))).rejects.toMatchObject({ code: 'OWNED_CART_INVALID_INPUT' })
    expect(invoked).toBe(0)
    await expect(db.transaction(tx => getOwnedCart(tx, Object.assign(Object.create({ role: 'admin' }), scope))))
      .rejects.toMatchObject({ code: 'OWNED_CART_INVALID_INPUT' })
    const other: CartAction = { type: 'addLine', variantId: SKU, qty: 1,
      price: { amount: 1n, currency: 'EUR', priceMode: 'inclusive' } }
    await expect(mutate('foreign', 0, other)).rejects.toSatisfy(isMixedCurrencyError)
    expect(await db.select().from(cart)).toHaveLength(0)
    expect(await db.select().from(ownedCartOperation)).toHaveLength(0)
  })

  it('rejects line-count and aggregate overflow without leaving an operation marker', async () => {
    const action: CartAction = { type: 'addLine', variantId: SKU, qty: 2, price: { amount: 9223372036854775807n, currency: 'USD', priceMode: 'exclusive' } }
    await expect(mutate('overflow', 0, action)).rejects.toMatchObject({ code: 'OWNED_CART_INVALID_INPUT' })
    expect(await db.select().from(cart)).toHaveLength(0)
    let revision = 0
    for (let i = 0; i < 128; i++) {
      const state = await mutate(`line-${i}`, revision, { type: 'addLine', variantId: crypto.randomUUID(), qty: 1,
        price: { amount: 0n, currency: 'USD', priceMode: 'exclusive' } })
      revision = state.revision
    }
    await expect(mutate('too-many', revision)).rejects.toMatchObject({ code: 'OWNED_CART_INVALID_INPUT' })
    expect(await db.select().from(ownedCartOperation)).toHaveLength(128)
  })
  it('rolls back the cart and revision when marker persistence fails, including a caught inner error', async () => {
    const first = await mutate('first', 0)
    await db.execute(sql`CREATE FUNCTION reject_cart_marker() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'private cart failure'; END $$`)
    await db.execute(sql`CREATE TRIGGER reject_cart_marker BEFORE INSERT ON owned_cart_operation FOR EACH ROW EXECUTE FUNCTION reject_cart_marker()`)
    try {
      let inner: unknown
      await expect(db.transaction(async tx => {
        try { await mutateOwnedCart(tx, scope, { operationId: 'fail', expectedRevision: 1, action: add() }) }
        catch (error) { inner = error }
      })).rejects.toMatchObject({ cause: { code: 'P0001' } })
      expect(inner).toMatchObject({ code: 'OWNED_CART_INTEGRITY', message: 'OWNED_CART_INTEGRITY' })
      expect(await db.transaction(tx => getOwnedCart(tx, scope))).toEqual(first)
      expect(await db.select().from(ownedCartOperation)).toHaveLength(1)
    } finally {
      await db.execute(sql`DROP TRIGGER reject_cart_marker ON owned_cart_operation`)
      await db.execute(sql`DROP FUNCTION reject_cart_marker()`)
    }
  })
  it('detects saved source corruption rather than returning another cart or fabricated subtotal', async () => {
    const first = await mutate('first', 0)
    await db.update(cartLine).set({ amount: -1n }).where(eq(cartLine.cartId, first.cart.id))
    await expect(db.transaction(tx => getOwnedCart(tx, scope))).rejects.toMatchObject({ code: 'OWNED_CART_INTEGRITY' })
    await expect(mutate('retry', 1)).rejects.toMatchObject({ code: 'OWNED_CART_INTEGRITY' })
  })
  it('preserves original records through repeatable migration and requires an actual transaction capability', async () => {
    const original = await mutate('first', 0)
    await pushOwnedCartSchema(db); await pushOwnedCartSchema(db)
    expect(await db.transaction(tx => getOwnedCart(tx, scope))).toEqual(original)
    await expect(getOwnedCart(db as unknown as PostgresTransaction<typeof ownedCartSchema>, scope)).rejects.toSatisfy(isTransactionCapabilityError)
    await expect(mutateOwnedCart(db as unknown as PostgresTransaction<typeof ownedCartSchema>, scope, { operationId: 'bad', expectedRevision: 0, action: add() })).rejects.toSatisfy(isTransactionCapabilityError)
    const error = new OwnedCartError('OWNED_CART_INVALID_INPUT', 'input')
    expect(isOwnedCartError(error)).toBe(true)
    expect(isOwnedCartError({ name: error.name, message: error.message, code: error.code, httpStatus: error.httpStatus })).toBe(true)
    expect(isOwnedCartError({ name: error.name, code: 'OTHER' })).toBe(false)
  })
})
