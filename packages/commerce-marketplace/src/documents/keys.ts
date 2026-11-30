import type { MarketplaceInvoiceScope } from './types.js'

/** This owner alone derives namespaces and original source references; none are user-supplied. */
export function issuerScope(scope: MarketplaceInvoiceScope, vendorId: string | null): { ownerRef: string } {
  return { ownerRef: vendorId === null ? `marketplace:${scope.marketplaceKey}:platform` : `marketplace:${scope.marketplaceKey}:seller:${vendorId}` }
}
export function refundSourceId(refundId: string, planId: string): string { return `${refundId}:${planId}` }
export function accountPaymentReference(orderId: string): string { return `marketplace-account:${orderId}` }
