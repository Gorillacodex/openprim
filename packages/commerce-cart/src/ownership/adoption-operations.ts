import { and, eq } from 'drizzle-orm'
import { getTransactionIdentity, type PostgresTransaction } from '@platform-modules/db'
import { withAdvisoryLock } from '@platform-modules/db/locking'
import { cartReduce } from '../reduce.js'
import { MixedCurrencyError } from '../errors.js'
import { createDbCartStore } from '../store-db/index.js'
import type { Cart } from '../types.js'
import { ownedCart } from './schema.js'
import { getOwnedCart } from './operations.js'
import type { OwnedCart, OwnedCartScope } from './types.js'
import { cartAdoption, type CartAdoptionSchema } from './adoption-schema.js'
import type { OwnedCartAdoption } from './adoption-types.js'
import { invalid, integrity, OwnedCartError, safely } from './errors.js'
import * as v from './validate.js'

function copied(value: OwnedCartAdoption): OwnedCartAdoption {
  const row = v.record(value, ['source','target','operationId','expectedSourceRevision','expectedTargetRevision'], 'input')
  const source = v.scope(row.source), target = v.scope(row.target)
  if (source.ownerRef === target.ownerRef || source.scopeKey !== target.scopeKey) invalid('scope')
  if (source.currency !== target.currency) throw new MixedCurrencyError(target.currency, source.currency)
  return { source, target, operationId: v.key(row.operationId, 'operationId', 128),
    expectedSourceRevision: v.integer(row.expectedSourceRevision, 'expectedSourceRevision', 0, v.MAX_REVISION - 1),
    expectedTargetRevision: v.integer(row.expectedTargetRevision, 'expectedTargetRevision', 0, v.MAX_REVISION - 1) }
}
async function saveRevision<S extends CartAdoptionSchema>(tx: PostgresTransaction<S>, scope: OwnedCartScope,
  previous: OwnedCart | null, next: Cart): Promise<OwnedCart> {
  const revision = (previous?.revision ?? 0) + 1
  v.integer(revision, 'revision', 1, v.MAX_REVISION)
  await createDbCartStore(tx).save(next)
  let saved: typeof ownedCart.$inferSelect | undefined
  if (previous) {
    [saved] = await tx.update(ownedCart).set({ revision }).where(and(eq(ownedCart.ownerRef, scope.ownerRef),
      eq(ownedCart.scopeKey, scope.scopeKey), eq(ownedCart.currency, scope.currency), eq(ownedCart.cartId, previous.cart.id),
      eq(ownedCart.revision, previous.revision))).returning()
  } else {
    [saved] = await tx.insert(ownedCart).values({ ...scope, cartId: next.id, revision }).returning()
  }
  integrity(saved !== undefined && saved.cartId === next.id && saved.ownerRef === scope.ownerRef
    && saved.scopeKey === scope.scopeKey && saved.currency === scope.currency && saved.revision === revision)
  const actual = await getOwnedCart(tx, scope)
  integrity(actual !== null && actual.revision === revision && v.sameCart(actual.cart, next))
  return actual
}
function originalResult(current: OwnedCart | null, id: string | null, revision: number): void {
  integrity(Number.isInteger(revision) && revision >= 0 && revision <= v.MAX_REVISION)
  if (id === null) integrity(revision === 0)
  else integrity(current !== null && current.cart.id === id && current.revision >= revision && revision > 0)
}
async function execute<S extends CartAdoptionSchema>(tx: PostgresTransaction<S>, input: OwnedCartAdoption, requestHash: string): Promise<OwnedCart | null> {
  let source = await getOwnedCart(tx, input.source), target = await getOwnedCart(tx, input.target)
  const predicate = and(eq(cartAdoption.sourceOwnerRef, input.source.ownerRef), eq(cartAdoption.scopeKey, input.source.scopeKey),
    eq(cartAdoption.operationId, input.operationId))
  const [prior] = await tx.select().from(cartAdoption).where(predicate).limit(1)
  if (prior) {
    if (prior.requestHash !== requestHash || prior.targetOwnerRef !== input.target.ownerRef || prior.currency !== input.target.currency) {
      throw new OwnedCartError('OWNED_CART_CONFLICT')
    }
    originalResult(source, prior.sourceCartId, prior.resultSourceRevision)
    originalResult(target, prior.targetCartId, prior.resultTargetRevision)
    return target
  }
  if (input.expectedSourceRevision !== (source?.revision ?? 0) || input.expectedTargetRevision !== (target?.revision ?? 0)) {
    throw new OwnedCartError('OWNED_CART_CONFLICT')
  }
  if (source && source.cart.lines.length > 0) {
    let next: Cart = target?.cart ?? { id: crypto.randomUUID(), currency: '', subtotal: 0n, lines: [] }
    const originals = new Map(next.lines.map(line => [line.variantId, line]))
    for (const line of source.cart.lines) {
      const preferred = originals.get(line.variantId) ?? line
      next = v.cart(cartReduce(next, { type: 'addLine', variantId: line.variantId, qty: line.qty,
        price: preferred.price, vendorId: preferred.vendorId }), next.id, input.target.currency)
    }
    const cleared = v.cart(cartReduce(source.cart, { type: 'clear' }), source.cart.id, input.source.currency)
    source = await saveRevision(tx, input.source, source, cleared)
    target = await saveRevision(tx, input.target, target, next)
  }
  const snapshot = { sourceOwnerRef: input.source.ownerRef, scopeKey: input.source.scopeKey, operationId: input.operationId,
    targetOwnerRef: input.target.ownerRef, currency: input.target.currency, requestHash,
    sourceCartId: source?.cart.id ?? null, targetCartId: target?.cart.id ?? null,
    resultSourceRevision: source?.revision ?? 0, resultTargetRevision: target?.revision ?? 0 }
  const [saved] = await tx.insert(cartAdoption).values(snapshot).returning()
  integrity(saved !== undefined && saved.sourceOwnerRef === snapshot.sourceOwnerRef && saved.targetOwnerRef === snapshot.targetOwnerRef
    && saved.scopeKey === snapshot.scopeKey && saved.currency === snapshot.currency && saved.operationId === snapshot.operationId
    && saved.requestHash === requestHash && saved.sourceCartId === snapshot.sourceCartId && saved.targetCartId === snapshot.targetCartId
    && saved.resultSourceRevision === snapshot.resultSourceRevision && saved.resultTargetRevision === snapshot.resultTargetRevision)
  return target
}
/** One original adoption, serialized with both owners' normal mutations. The host proves both scope identities. */
export async function adoptOwnedCart<S extends CartAdoptionSchema>(tx: PostgresTransaction<S>, value: OwnedCartAdoption): Promise<OwnedCart | null> {
  getTransactionIdentity(tx)
  const input = copied(value), requestHash = await v.hash(input)
  const sourceKey = await v.lockKey(input.source), targetKey = await v.lockKey(input.target)
  const keys = [...new Set([sourceKey, targetKey])].sort((left, right) => left < right ? -1 : left > right ? 1 : 0)
  return safely(() => tx.transaction(scoped => {
    const lock = (index: number): Promise<OwnedCart | null> => index === keys.length ? execute(scoped, input, requestHash)
      : withAdvisoryLock(scoped, keys[index]!, () => lock(index + 1), 'postgres')
    return lock(0)
  }))
}
