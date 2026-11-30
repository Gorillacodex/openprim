import { and, eq } from 'drizzle-orm'
import { getTransactionIdentity, type PostgresTransaction } from '@platform-modules/db'
import { withAdvisoryLock } from '@platform-modules/db/locking'
import { cartReduce } from '../reduce.js'
import { MixedCurrencyError } from '../errors.js'
import { createDbCartStore } from '../store-db/index.js'
import type { Cart } from '../types.js'
import { ownedCart, ownedCartOperation, type OwnedCartSchema } from './schema.js'
import type { OwnedCart, OwnedCartMutation, OwnedCartScope } from './types.js'
import { OwnedCartError, integrity, safely } from './errors.js'
import * as v from './validate.js'

type OwnedRow = typeof ownedCart.$inferSelect
function predicate(scope: OwnedCartScope) { return and(eq(ownedCart.ownerRef, scope.ownerRef), eq(ownedCart.scopeKey, scope.scopeKey)) }
async function snapshot<S extends OwnedCartSchema>(tx: PostgresTransaction<S>, scope: OwnedCartScope, row: OwnedRow): Promise<OwnedCart> {
  integrity(row.ownerRef === scope.ownerRef && row.scopeKey === scope.scopeKey && Number.isInteger(row.revision)
    && row.revision >= 1 && row.revision <= v.MAX_REVISION)
  if (row.currency !== scope.currency) throw new OwnedCartError('OWNED_CART_CONFLICT')
  try {
    const loaded = await createDbCartStore(tx).load(row.cartId)
    integrity(loaded !== null)
    return { ...scope, revision: row.revision, cart: v.cart(loaded, row.cartId, scope.currency) }
  } catch { throw new OwnedCartError('OWNED_CART_INTEGRITY') }
}
/** Reading acquires the same scoped lock as mutations, without creating a draft or changing a revision. */
export async function getOwnedCart<S extends OwnedCartSchema>(tx: PostgresTransaction<S>, value: OwnedCartScope): Promise<OwnedCart | null> {
  getTransactionIdentity(tx)
  const scope = v.scope(value), key = await v.lockKey(scope)
  return safely(() => tx.transaction(scoped => withAdvisoryLock(scoped, key, async () => {
    const [row] = await scoped.select().from(ownedCart).where(predicate(scope)).limit(1)
    return row ? snapshot(scoped, scope, row) : null
  }, 'postgres')))
}
/** Original reducer and DB store own cart behavior. The overlay adds identity, revision and replay protection. */
export async function mutateOwnedCart<S extends OwnedCartSchema>(tx: PostgresTransaction<S>, scopeValue: OwnedCartScope, value: OwnedCartMutation): Promise<OwnedCart> {
  getTransactionIdentity(tx)
  const scope = v.scope(scopeValue), input = v.mutation(value)
  const requestHash = await v.hash({ scope, input }), key = await v.lockKey(scope)
  return safely(() => tx.transaction(scoped => withAdvisoryLock(scoped, key, async () => {
    const [row] = await scoped.select().from(ownedCart).where(predicate(scope)).limit(1).for('update')
    const current = row ? await snapshot(scoped, scope, row) : null
    if (row) {
      const [operation] = await scoped.select().from(ownedCartOperation)
        .where(and(eq(ownedCartOperation.cartId, row.cartId), eq(ownedCartOperation.operationId, input.operationId))).limit(1)
      if (operation) {
        integrity(Number.isInteger(operation.resultRevision) && operation.resultRevision >= 1 && operation.resultRevision <= row.revision)
        if (operation.requestHash !== requestHash) throw new OwnedCartError('OWNED_CART_CONFLICT')
        return current!
      }
    }
    if (input.expectedRevision !== (current?.revision ?? 0)) throw new OwnedCartError('OWNED_CART_CONFLICT')
    if (input.action.type === 'addLine' && input.action.price.currency !== scope.currency) {
      throw new MixedCurrencyError(scope.currency, input.action.price.currency)
    }
    const original: Cart = current?.cart ?? { id: crypto.randomUUID(), currency: '', lines: [], subtotal: 0n }
    const next = v.cart(cartReduce(original, input.action), original.id, scope.currency)
    const store = createDbCartStore(scoped)
    await store.save(next)
    const revision = input.expectedRevision + 1
    let saved: OwnedRow | undefined
    if (row) {
      [saved] = await scoped.update(ownedCart).set({ revision }).where(and(predicate(scope), eq(ownedCart.cartId, row.cartId),
        eq(ownedCart.currency, scope.currency), eq(ownedCart.revision, input.expectedRevision))).returning()
    } else {
      [saved] = await scoped.insert(ownedCart).values({ ...scope, cartId: next.id, revision }).returning()
    }
    integrity(saved !== undefined && saved.cartId === next.id && saved.revision === revision && saved.currency === scope.currency
      && saved.ownerRef === scope.ownerRef && saved.scopeKey === scope.scopeKey)
    const [operation] = await scoped.insert(ownedCartOperation).values({ cartId: next.id, operationId: input.operationId, requestHash, resultRevision: revision }).returning()
    integrity(operation !== undefined && operation.cartId === next.id && operation.operationId === input.operationId
      && operation.requestHash === requestHash && operation.resultRevision === revision)
    const observed = await snapshot(scoped, scope, saved)
    integrity(v.sameCart(observed.cart, next))
    return observed
  }, 'postgres')))
}
