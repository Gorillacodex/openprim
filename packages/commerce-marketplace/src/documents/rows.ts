import { and, eq } from 'drizzle-orm'
import type { Querier } from '@platform-modules/db'
import { getInvoiceDocument, preparedInvoiceDocument, type PreparedInvoiceDocument } from '@platform-modules/invoicing/documents'
import { marketplaceInvoiceDocument, purchaseInvoicePlan, type MarketplaceDocumentsSchema } from './schema.js'
import type { MarketplaceDocument, MarketplaceDocumentReceipt } from './types.js'
import { issuerScope, refundSourceId } from './keys.js'
import { integrity, stored } from './errors.js'
import { planParty, planRule, type PlanRow } from './source.js'
import * as v from './validate.js'

export type MappingRow = typeof marketplaceInvoiceDocument.$inferSelect
export function receipt(value: PreparedInvoiceDocument): MarketplaceDocumentReceipt {
  return { id: value.id, issuerId: value.issuerId, documentType: value.documentType, currency: value.currency,
    language: value.language, totalMinor: value.totalMinor, originalDocumentId: value.originalDocumentId,
    createdAt: new Date(value.createdAt), state: value.state, result: value.result === null ? null : { ...value.result } }
}
export async function mappingView<S extends MarketplaceDocumentsSchema>(q: Querier<S>, mapping: MappingRow, plan?: PlanRow): Promise<MarketplaceDocument> {
  let original = plan
  if (!original) [original] = await q.select().from(purchaseInvoicePlan).where(eq(purchaseInvoicePlan.id, mapping.planId)).limit(1)
  integrity(original !== undefined && original.marketplaceKey === mapping.marketplaceKey && original.purchaseId === mapping.purchaseId
    && original.orderId === mapping.orderId && original.buyerUserId === mapping.buyerUserId
    && original.vendorId === mapping.vendorId && original.sellerOwnerUserId === mapping.sellerOwnerUserId)
  stored(() => { planParty(original!); planRule(original!); v.date(mapping.createdAt, 'createdAt') })
  const scope = issuerScope(original, original.vendorId)
  const [prepared] = await q.select().from(preparedInvoiceDocument).where(and(eq(preparedInvoiceDocument.id, mapping.id), eq(preparedInvoiceDocument.ownerRef, scope.ownerRef))).limit(1)
  integrity(prepared !== undefined && prepared.requestHash === mapping.preparedRequestHash && prepared.issuerId === original.issuerId
    && prepared.currency === original.currency && prepared.language === original.language
    && prepared.customerName === original.customerName && prepared.customerEmail === original.customerEmail && prepared.customerTaxId === original.customerTaxId)
  if (mapping.kind === 'sale') integrity(mapping.refundId === null && prepared.sourceType === 'marketplace_sale' && prepared.sourceId === original.id
    && prepared.originalDocumentId === null && prepared.documentType === original.documentType && prepared.totalMinor === original.totalMinor && prepared.taxMinor === original.taxMinor)
  else integrity(mapping.kind === 'refund' && mapping.refundId !== null && prepared.sourceType === 'marketplace_refund'
    && prepared.sourceId === refundSourceId(mapping.refundId, original.id) && prepared.documentType === 'credit_note' && prepared.originalDocumentId !== null)
  const document = await getInvoiceDocument(q, scope, mapping.id)
  integrity(document !== null)
  return { id: mapping.id, purchaseId: mapping.purchaseId, orderId: mapping.orderId, buyerUserId: mapping.buyerUserId,
    vendorId: mapping.vendorId, refundId: mapping.refundId, document: receipt(document) }
}
