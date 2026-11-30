import { and, eq, notInArray } from 'drizzle-orm'
import { getTransactionIdentity, type PostgresTransaction } from '@platform-modules/db'
import { ProductValidationError } from './errors.js'
import { getProductById, UUID_RE } from './reads.js'
import { product, variant, type CatalogSchema } from './schema.js'
import type { Variant, VariantPrice, VariantStatus } from './types.js'
import { copyVariantInputs } from './variant-validation.js'
export { copyVariantInputs as prepareVariantInputs } from './variant-validation.js'
import { setVariantPrices } from './writes.js'

export interface VariantInput {
  id?: string
  sku: string
  status: VariantStatus
  attributes: Record<string, unknown>
  prices: VariantPrice[]
}
export interface ReplaceProductVariantsInput {
  productId: string
  variants: readonly VariantInput[]
}

/** Complete snapshot: retain identities, replace supplied prices, archive omitted variants. */
export async function replaceProductVariants<S extends CatalogSchema>(
  tx: PostgresTransaction<S>,
  input: ReplaceProductVariantsInput,
): Promise<Variant[]> {
  getTransactionIdentity(tx)
  if (!input || typeof input.productId !== 'string' || !UUID_RE.test(input.productId)) {
    throw new ProductValidationError('productId')
  }
  const productId = input.productId.toLowerCase()
  const entries = copyVariantInputs(input.variants)
  return tx.transaction(scoped => replaceSnapshot(scoped, productId, entries))
}

async function replaceSnapshot<S extends CatalogSchema>(
  tx: PostgresTransaction<S>, productId: string, entries: readonly VariantInput[],
): Promise<Variant[]> {
  const [parent] = await tx.select({ id: product.id }).from(product).where(eq(product.id, productId)).for('update')
  if (!parent) throw new ProductValidationError('productId', 'not found')
  const existing = await tx.select().from(variant).where(eq(variant.productId, productId))
  const byId = new Map(existing.map(row => [row.id, row]))
  const bySku = new Map(existing.map(row => [row.sku, row]))
  const identities = new Set<string>()
  // Resolve the whole snapshot before writes: a rename may not adopt another SKU's identity.
  const resolved = entries.map(entry => {
    const row = entry.id === undefined ? bySku.get(entry.sku) : byId.get(entry.id)
    if (entry.id !== undefined && !row) throw new ProductValidationError('variantId', 'not found')
    const sameSku = bySku.get(entry.sku)
    if (sameSku && sameSku.id !== row?.id) throw new ProductValidationError('sku', 'conflict')
    if (row && identities.has(row.id)) throw new ProductValidationError('variantId', 'duplicate')
    if (row) identities.add(row.id)
    return { entry, row }
  })
  const kept: string[] = []
  for (const { entry, row } of resolved) {
    const values = { sku: entry.sku, attributes: entry.attributes, status: entry.status }
    const [saved] = row
      ? await tx.update(variant).set(values).where(and(eq(variant.id, row.id), eq(variant.productId, productId))).returning({ id: variant.id })
      : await tx.insert(variant).values({ productId, ...values }).returning({ id: variant.id })
    if (!saved) throw new ProductValidationError('variantId', 'write failed')
    kept.push(saved.id)
    await setVariantPrices(tx, saved.id, entry.prices)
  }
  await tx.update(variant).set({ status: 'archived' }).where(and(
    eq(variant.productId, productId), kept.length ? notInArray(variant.id, kept) : undefined,
  ))
  const saved = await getProductById(tx, productId, { audience: 'admin' })
  if (!saved) throw new ProductValidationError('productId', 'not found after update')
  return saved.variants
}
