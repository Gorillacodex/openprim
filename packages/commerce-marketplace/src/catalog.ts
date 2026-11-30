/** Public seller-aware discovery; no private vendor identity or alternate catalog hydration engine. */
export { listPublicMarketplaceProducts, getPublicMarketplaceProduct } from './catalog/read.js'
export { MarketplaceCatalogError, isMarketplaceCatalogError } from './catalog/errors.js'
export type { MarketplaceCatalogErrorCode } from './catalog/errors.js'
export type { MarketplaceCatalogMarket, MarketplaceCatalogItem, MarketplaceCatalogInput,
  MarketplaceCatalogPage, MarketplaceCatalogProductInput } from './catalog/types.js'
