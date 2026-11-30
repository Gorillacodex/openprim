/**
 * commerce-storefront blueprint · wiring seam for `@platform-modules/commerce-catalog`.
 *
 * Adapter-minimalism: bind catalog read/write exports to the host's Querier. pushSchema runs once
 * at factory time; a real host registers catalog tables in its migration set instead.
 */
import {
  getProductById,
  getProductBySlug,
  listProducts,
  pushSchema,
  resolvePrice,
  setProductStatus,
  setVariantPrices,
  upsertProduct,
  type CatalogFilter,
  type CatalogSchema,
  type Product,
  type ProductInput,
  type ProductStatus,
  type ReadOpts,
  type Variant,
  type VariantPrice,
} from '@platform-modules/commerce-catalog'
import type { TransactionalDatabase } from '@platform-modules/db'

export type CatalogDb = TransactionalDatabase<CatalogSchema>

export type StorefrontCatalog = {
  db: CatalogDb
  listProducts: (filter: CatalogFilter) => ReturnType<typeof listProducts>
  getProductBySlug: (slug: string, opts: ReadOpts) => ReturnType<typeof getProductBySlug>
  getProductById: (id: string, opts: ReadOpts) => ReturnType<typeof getProductById>
  upsertProduct: (input: ProductInput) => Promise<Product>
  setProductStatus: (id: string, status: ProductStatus) => ReturnType<typeof setProductStatus>
  setVariantPrices: (variantId: string, prices: VariantPrice[]) => ReturnType<typeof setVariantPrices>
  resolvePrice: (variant: Variant, currency: string) => ReturnType<typeof resolvePrice>
}

export async function createStorefrontCatalog(db: CatalogDb): Promise<StorefrontCatalog> {
  await pushSchema(db)
  return {
    db,
    listProducts: (filter) => listProducts(db, filter),
    getProductBySlug: (slug, opts) => getProductBySlug(db, slug, opts),
    getProductById: (id, opts) => getProductById(db, id, opts),
    upsertProduct: (input) => upsertProduct(db, input),
    setProductStatus: (id, status) => setProductStatus(db, id, status),
    setVariantPrices: (variantId, prices) => db.transaction(tx => setVariantPrices(tx, variantId, prices)),
    resolvePrice,
  }
}
