import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq, sql } from 'drizzle-orm'
import { createPgliteClient } from '@platform-modules/db/pglite'
import { isTransactionCapabilityError, type PostgresTransaction } from '@platform-modules/db'
import { cartReduce, type CartAction } from './index.js'
import { pushSchema, cartLine } from './store-db/index.js'
import { getOwnedCart, mutateOwnedCart, pushOwnedCartSchema, ownedCart, type OwnedCartScope } from './ownership.js'
import { adoptOwnedCart, pushCartAdoptionSchema, cartAdoptionSchema, cartAdoption, type OwnedCartAdoption } from './ownership/adoption.js'

let db: ReturnType<typeof createPgliteClient<typeof cartAdoptionSchema>>
const source = { ownerRef: 'visitor-original', scopeKey: 'us', currency: 'USD' }
const target = { ownerRef: 'buyer-original', scopeKey: 'us', currency: 'USD' }
const SKU = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
function add(variantId = SKU, qty = 1, amount = 123n): CartAction {
  return { type: 'addLine', variantId, qty, price: { amount, currency: 'USD', priceMode: 'exclusive' }, vendorId: 'seller-a' }
}
const mutate = (scope: OwnedCartScope, operationId: string, expectedRevision: number, action: CartAction) =>
  db.transaction(tx => mutateOwnedCart(tx, scope, { operationId, expectedRevision, action }))
const read = (scope: OwnedCartScope) => db.transaction(tx => getOwnedCart(tx, scope))
const input = (expectedSourceRevision = 1, expectedTargetRevision = 0): OwnedCartAdoption =>
  ({ source: { ...source }, target: { ...target }, operationId: 'adopt-original', expectedSourceRevision, expectedTargetRevision })
const adopt = (value = input()) => db.transaction(tx => adoptOwnedCart(tx, value))
beforeAll(async () => { db = createPgliteClient({ schema: cartAdoptionSchema }); await pushSchema(db); await pushOwnedCartSchema(db); await pushCartAdoptionSchema(db) })
beforeEach(async () => { await db.execute(sql`TRUNCATE cart_adoption, owned_cart_operation, owned_cart, cart_line, cart CASCADE`) })
afterAll(async () => { await db?.$client.close() })

describe('original owned cart adoption', () => {
  it('records an absent-source no-op without inventing either cart, including replay after later source creation', async () => {
    expect(await adopt(input(0, 0))).toBeNull()
    expect(await db.select().from(ownedCart)).toHaveLength(0)
    expect(await db.select().from(cartAdoption)).toHaveLength(1)
    const guest = await mutate(source, 'later-add', 0, add())
    expect(await adopt(input(0, 0))).toBeNull()
    expect(await read(source)).toEqual(guest)
    expect(await read(target)).toBeNull()
  })
  it('adopts original source once and clears its original cart without deleting its history', async () => {
    const guest = await mutate(source, 'guest-add', 0, add(SKU, 2))
    const actual = await adopt()
    expect(actual).toMatchObject({ ...target, revision: 1, cart: { subtotal: 246n, currency: 'USD', lines: [{ variantId: SKU, qty: 2 }] } })
    expect(actual!.cart.id).not.toBe(guest.cart.id)
    expect(await read(source)).toMatchObject({ ...source, revision: 2, cart: { id: guest.cart.id, lines: [], currency: '', subtotal: 0n } })
    expect(await adopt()).toEqual(actual)
    expect(await mutate(source, 'guest-add', 0, add(SKU, 2))).toEqual(await read(source))
    expect(await db.select().from(cartAdoption)).toHaveLength(1)
  })
  it('uses native reducer behavior while preserving target prices/vendors on common variants', async () => {
    const guest = await mutate(source, 'guest', 0, add(SKU, 3, 99n))
    const buyer = await mutate(target, 'buyer', 0, add(SKU, 2, 123n))
    const sku2 = crypto.randomUUID()
    const second = await mutate(source, 'guest-second', 1, add(sku2, 1, 200n))
    const merged = await adopt(input(2, 1))
    const repeated = cartReduce(buyer.cart, { type: 'addLine', variantId: SKU, qty: guest.cart.lines[0]!.qty,
      price: buyer.cart.lines[0]!.price, vendorId: buyer.cart.lines[0]!.vendorId })
    expect(merged!.cart.lines.find(line => line.variantId === SKU)).toEqual(repeated.lines[0])
    expect(merged).toMatchObject({ revision: 2, cart: { id: buyer.cart.id, subtotal: 815n } })
    expect(merged!.cart.lines.find(line => line.variantId === sku2)).toMatchObject({ qty: 1, price: { amount: 200n } })
    expect(merged!.cart.lines.find(line => line.variantId === sku2)?.lineId).not.toBe(second.cart.lines.find(line => line.variantId === sku2)?.lineId)
  })
  it('returns current target on original replay without consuming later guest edits', async () => {
    await mutate(source, 'guest', 0, add())
    const merged = (await adopt())!
    const changed = await mutate(target, 'buyer-quantity', 1, { type: 'setQty', lineId: merged.cart.lines[0]!.lineId, qty: 7 })
    const freshGuest = await mutate(source, 'fresh-guest', 2, add(SKU, 3))
    expect(await adopt()).toEqual(changed)
    expect(await read(source)).toEqual(freshGuest)
    const second = await adopt({ ...input(3, 2), operationId: 'second-adoption' })
    expect(second!.cart.lines[0]!.qty).toBe(10)
    expect(second!.revision).toBe(3)
    expect((await read(source))!.revision).toBe(4)
    expect(await adopt()).toEqual(second)
  })
  it('keeps empty-source no-op target revisions unchanged but binds the original intent', async () => {
    const guest = await mutate(source, 'empty', 0, { type: 'clear' })
    const buyer = await mutate(target, 'buyer', 0, add())
    expect(await adopt(input(1, 1))).toEqual(buyer)
    expect(await read(source)).toEqual(guest)
    expect(await read(target)).toEqual(buyer)
    await expect(adopt({ ...input(1, 1), target: { ...target, ownerRef: 'another-buyer' } })).rejects.toMatchObject({ code: 'OWNED_CART_CONFLICT' })
  })
  it('rejects stale revisions and changed original intents with no partial transfer', async () => {
    const guest = await mutate(source, 'guest', 0, add())
    await expect(adopt(input(0, 0))).rejects.toMatchObject({ code: 'OWNED_CART_CONFLICT' })
    await expect(adopt(input(1, 1))).rejects.toMatchObject({ code: 'OWNED_CART_CONFLICT' })
    expect(await read(source)).toEqual(guest); expect(await read(target)).toBeNull()
    const merged = await adopt()
    await expect(adopt({ ...input(), expectedTargetRevision: 1 })).rejects.toMatchObject({ code: 'OWNED_CART_CONFLICT' })
    await expect(adopt({ ...input(), target: { ...target, ownerRef: 'other' } })).rejects.toMatchObject({ code: 'OWNED_CART_CONFLICT' })
    expect(await read(target)).toEqual(merged)
  })
  it('copies nested owner/intent data before the first asynchronous boundary', async () => {
    await mutate(source, 'guest', 0, add())
    const value = input()
    const result = await db.transaction(tx => {
      const pending = adoptOwnedCart(tx, value)
      value.source.ownerRef = 'stolen'; value.target.currency = 'EUR'; value.operationId = 'changed'
      return pending
    })
    expect(result).toMatchObject(target)
    expect(await adopt()).toEqual(result)
  })
  it('refuses same owners, mixed scopes/currencies, unsafe shapes and accessors before effects', async () => {
    await mutate(source, 'guest', 0, add())
    const wrong = [
      { ...input(), target: { ...target, ownerRef: source.ownerRef } },
      { ...input(), target: { ...target, scopeKey: 'other' } },
      { ...input(), operationId: '' }, { ...input(), expectedSourceRevision: -1 },
      { ...input(), expectedTargetRevision: 2147483647 }, { ...input(), role: 'admin' },
    ]
    for (const value of wrong) await expect(adopt(value)).rejects.toMatchObject({ code: 'OWNED_CART_INVALID_INPUT' })
    await expect(adopt({ ...input(), target: { ...target, currency: 'EUR' } })).rejects.toMatchObject({ code: 'MIXED_CURRENCY' })
    let called = false
    const value = Object.defineProperty(input(), 'target', { get() { called = true; return target } })
    await expect(adopt(value)).rejects.toMatchObject({ code: 'OWNED_CART_INVALID_INPUT' })
    expect(called).toBe(false)
    expect(await db.select().from(cartAdoption)).toHaveLength(0)
    expect(await read(target)).toBeNull()
  })
  it('rejects quantity and subtotal overflow without clearing the original draft', async () => {
    const guest = await mutate(source, 'guest', 0, add(SKU, 2147483647, 0n))
    const buyer = await mutate(target, 'buyer', 0, add(SKU, 1, 0n))
    await expect(adopt(input(1, 1))).rejects.toMatchObject({ code: 'OWNED_CART_INVALID_INPUT' })
    expect(await read(source)).toEqual(guest); expect(await read(target)).toEqual(buyer)
    await mutate(source, 'smaller', 1, { type: 'setQty', lineId: guest.cart.lines[0]!.lineId, qty: 1 })
    await db.update(cartLine).set({ amount: 9223372036854775807n }).where(eq(cartLine.cartId, buyer.cart.id))
    await expect(adopt(input(2, 1))).rejects.toMatchObject({ code: 'OWNED_CART_INVALID_INPUT' })
    expect((await read(source))!.cart.lines[0]!.qty).toBe(1)
    expect(await db.select().from(cartAdoption)).toHaveLength(0)
  })
  it('enforces the original distinct-variant limit atomically during adoption', async () => {
    const guest = await mutate(source, 'guest', 0, add())
    let revision = 0
    for (let index = 0; index < 128; index++) {
      const buyer = await mutate(target, 'line-' + index, revision, add(crypto.randomUUID(), 1, 0n))
      revision = buyer.revision
    }
    const before = await read(target)
    await expect(adopt(input(1, revision))).rejects.toMatchObject({ code: 'OWNED_CART_INVALID_INPUT' })
    expect(await read(source)).toEqual(guest); expect(await read(target)).toEqual(before)
    expect(await db.select().from(cartAdoption)).toHaveLength(0)
  })

  it('rolls both carts and revisions back after a caught failed marker insertion', async () => {
    const guest = await mutate(source, 'guest', 0, add()), buyer = await mutate(target, 'buyer', 0, add(crypto.randomUUID(), 1))
    await db.execute(sql`CREATE FUNCTION reject_cart_adoption() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'private adoption data'; END $$`)
    await db.execute(sql`CREATE TRIGGER reject_cart_adoption BEFORE INSERT ON cart_adoption FOR EACH ROW EXECUTE FUNCTION reject_cart_adoption()`)
    try {
      let inner: unknown
      await expect(db.transaction(async tx => {
        try { await adoptOwnedCart(tx, input(1, 1)) } catch (error) { inner = error }
      })).rejects.toMatchObject({ cause: { code: 'P0001' } })
      expect(inner).toMatchObject({ code: 'OWNED_CART_INTEGRITY', message: 'OWNED_CART_INTEGRITY' })
      expect(await read(source)).toEqual(guest); expect(await read(target)).toEqual(buyer)
      expect(await db.select().from(cartAdoption)).toHaveLength(0)
    } finally {
      await db.execute(sql`DROP TRIGGER reject_cart_adoption ON cart_adoption`)
      await db.execute(sql`DROP FUNCTION reject_cart_adoption()`)
    }
    expect((await adopt(input(1, 1)))!.cart.lines).toHaveLength(2)
  })
  it('replays schema installation and requires actual transaction capability', async () => {
    await mutate(source, 'guest', 0, add())
    const value = await adopt()
    await pushCartAdoptionSchema(db); await pushCartAdoptionSchema(db)
    expect(await adopt()).toEqual(value)
    await expect(adoptOwnedCart(db as unknown as PostgresTransaction<typeof cartAdoptionSchema>, input())).rejects.toSatisfy(isTransactionCapabilityError)
    expect(await db.select().from(cartAdoption)).toHaveLength(1)
  })
})
