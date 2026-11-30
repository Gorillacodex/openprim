import { sql } from 'drizzle-orm'
import { bigint, boolean, check, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { accountsDbSchema, type AccountsDbSchema } from '@platform-modules/ledger/accounts'
import { order, orderLine, refundIntent, ordersSchema, type OrdersSchema } from '../schema.js'
import type { OrderFinanceRefundState } from './types.js'

export const orderFinance = pgTable('order_finance', {
  orderId: uuid('order_id').primaryKey().references(() => order.id),
  requestHash: text('request_hash').notNull(), chargeKey: text('charge_key').notNull(), currency: text('currency').notNull(),
  provider: text('provider'), totalMinor: bigint('total_minor', { mode: 'bigint' }).notNull(),
  externalMinor: bigint('external_minor', { mode: 'bigint' }).notNull(), creditMinor: bigint('credit_minor', { mode: 'bigint' }).notNull(),
  creditAccountId: uuid('credit_account_id'), creditOwnerRef: text('credit_owner_ref'), creditReservationId: uuid('credit_reservation_id'),
  status: text('status').$type<'unpaid' | 'paid'>().notNull().default('unpaid'),
  providerRef: text('provider_ref'), paidAt: timestamp('paid_at', { withTimezone: true, precision: 3 }),
  createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull(),
}, t => [
  uniqueIndex('order_finance_charge_key_uq').on(t.chargeKey),
  uniqueIndex('order_finance_credit_reservation_uq').on(t.creditReservationId).where(sql`${t.creditReservationId} IS NOT NULL`),
  uniqueIndex('order_finance_payment_ref_uq').on(t.provider, t.providerRef).where(sql`${t.providerRef} IS NOT NULL`),
  check('order_finance_identity_check', sql`${t.requestHash} ~ '^[a-f0-9]{64}$' AND ${t.currency} ~ '^[A-Z]{3}$' AND length(${t.chargeKey}) BETWEEN 1 AND 200`),
  check('order_finance_amount_check', sql`${t.totalMinor} >= 0 AND ${t.externalMinor} BETWEEN 0 AND 9007199254740991 AND ${t.creditMinor} >= 0 AND ${t.externalMinor} + ${t.creditMinor} = ${t.totalMinor}`),
  check('order_finance_source_check', sql`((${t.externalMinor} = 0 AND ${t.provider} IS NULL) OR (${t.externalMinor} > 0 AND ${t.provider} IS NOT NULL)) AND ((${t.creditMinor} = 0 AND ${t.creditAccountId} IS NULL AND ${t.creditOwnerRef} IS NULL AND ${t.creditReservationId} IS NULL) OR (${t.creditMinor} > 0 AND ${t.creditAccountId} IS NOT NULL AND ${t.creditOwnerRef} IS NOT NULL AND ${t.creditReservationId} IS NOT NULL))`),
  check('order_finance_receipt_check', sql`(${t.status} = 'unpaid' AND ${t.providerRef} IS NULL AND ${t.paidAt} IS NULL) OR (${t.status} = 'paid' AND ${t.paidAt} IS NOT NULL AND ((${t.externalMinor} = 0 AND ${t.providerRef} IS NULL) OR (${t.externalMinor} > 0 AND ${t.providerRef} IS NOT NULL)))`),
])
export const orderFinanceItem = pgTable('order_finance_item', {
  orderId: uuid('order_id').notNull().references(() => orderFinance.orderId),
  itemId: text('item_id').notNull(), position: integer('position').notNull(),
  orderLineId: uuid('order_line_id').references(() => orderLine.id), vendorId: text('vendor_id'),
  originalNetMinor: bigint('original_net_minor', { mode: 'bigint' }).notNull(),
  discountNetMinor: bigint('discount_net_minor', { mode: 'bigint' }).notNull(),
  taxMinor: bigint('tax_minor', { mode: 'bigint' }).notNull(), platformTaxMinor: bigint('platform_tax_minor', { mode: 'bigint' }).notNull(),
  vendorShareMinor: bigint('vendor_share_minor', { mode: 'bigint' }).notNull(), rewardBudgetMinor: bigint('reward_budget_minor', { mode: 'bigint' }).notNull(),
  totalMinor: bigint('total_minor', { mode: 'bigint' }).notNull(), externalMinor: bigint('external_minor', { mode: 'bigint' }).notNull(),
  creditMinor: bigint('credit_minor', { mode: 'bigint' }).notNull(),
  rateBasisPoints: integer('rate_basis_points').notNull(), rateJurisdiction: text('rate_jurisdiction').notNull(), rateRuleRef: text('rate_rule_ref').notNull(),
  refundedMinor: bigint('refunded_minor', { mode: 'bigint' }).notNull().default(sql`0`),
  refundedVendorMinor: bigint('refunded_vendor_minor', { mode: 'bigint' }).notNull().default(sql`0`),
  refundedTaxMinor: bigint('refunded_tax_minor', { mode: 'bigint' }).notNull().default(sql`0`),
  refundedNetMinor: bigint('refunded_net_minor', { mode: 'bigint' }).notNull().default(sql`0`),
  refundedExternalMinor: bigint('refunded_external_minor', { mode: 'bigint' }).notNull().default(sql`0`),
  refundedCreditMinor: bigint('refunded_credit_minor', { mode: 'bigint' }).notNull().default(sql`0`),
}, t => [
  primaryKey({ columns: [t.orderId, t.itemId] }),
  uniqueIndex('order_finance_item_position_uq').on(t.orderId, t.position),
  uniqueIndex('order_finance_item_line_uq').on(t.orderLineId).where(sql`${t.orderLineId} IS NOT NULL`),
  check('order_finance_item_identity_check', sql`length(${t.itemId}) BETWEEN 1 AND 128 AND ${t.position} BETWEEN 0 AND 511 AND ${t.rateBasisPoints} BETWEEN 0 AND 1000000 AND length(${t.rateJurisdiction}) BETWEEN 1 AND 128 AND length(${t.rateRuleRef}) BETWEEN 1 AND 256`),
  check('order_finance_item_value_check', sql`${t.originalNetMinor} >= 0 AND ${t.discountNetMinor} BETWEEN 0 AND ${t.originalNetMinor} AND ${t.taxMinor} >= 0 AND ${t.totalMinor} = ${t.originalNetMinor} - ${t.discountNetMinor} + ${t.taxMinor} AND ${t.platformTaxMinor} BETWEEN 0 AND ${t.taxMinor} AND ${t.vendorShareMinor} BETWEEN 0 AND ${t.totalMinor} AND (${t.vendorId} IS NOT NULL OR ${t.vendorShareMinor} = 0) AND ${t.vendorShareMinor} >= ${t.taxMinor} - ${t.platformTaxMinor} AND ${t.rewardBudgetMinor} BETWEEN 0 AND ${t.totalMinor} - ${t.vendorShareMinor} - ${t.platformTaxMinor} AND (${t.orderLineId} IS NOT NULL OR ${t.discountNetMinor} = 0)`),
  check('order_finance_item_tender_check', sql`${t.externalMinor} >= 0 AND ${t.creditMinor} >= 0 AND ${t.externalMinor} + ${t.creditMinor} = ${t.totalMinor}`),
  check('order_finance_item_refund_check', sql`${t.refundedMinor} BETWEEN 0 AND ${t.totalMinor} AND ${t.refundedVendorMinor} BETWEEN 0 AND ${t.vendorShareMinor} AND ${t.refundedTaxMinor} BETWEEN 0 AND ${t.taxMinor} AND ${t.refundedNetMinor} BETWEEN 0 AND ${t.originalNetMinor} - ${t.discountNetMinor} AND ${t.refundedTaxMinor} + ${t.refundedNetMinor} = ${t.refundedMinor} AND ${t.refundedExternalMinor} BETWEEN 0 AND ${t.externalMinor} AND ${t.refundedCreditMinor} BETWEEN 0 AND ${t.creditMinor} AND ${t.refundedExternalMinor} + ${t.refundedCreditMinor} = ${t.refundedMinor}`),
])
export const orderFinanceRefund = pgTable('order_finance_refund', {
  id: uuid('id').primaryKey().references(() => refundIntent.id), orderId: uuid('order_id').notNull().references(() => orderFinance.orderId),
  operationId: text('operation_id').notNull(), requestHash: text('request_hash').notNull(),
  actorUserId: uuid('actor_user_id'), actorVendorId: text('actor_vendor_id'), actorIsAdmin: boolean('actor_is_admin').notNull(),
  currency: text('currency').notNull(), provider: text('provider'),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  externalMinor: bigint('external_minor', { mode: 'bigint' }).notNull(), creditMinor: bigint('credit_minor', { mode: 'bigint' }).notNull(),
  state: text('state').$type<OrderFinanceRefundState>().notNull().default('ready'),
  providerRef: text('provider_ref'), errorCode: text('error_code'),
  dispatchedAt: timestamp('dispatched_at', { withTimezone: true, precision: 3 }),
  createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull(),
}, t => [
  uniqueIndex('order_finance_refund_operation_uq').on(t.orderId, t.operationId),
  uniqueIndex('order_finance_refund_active_uq').on(t.orderId).where(sql`${t.state} IN ('ready','submitting','pending','unknown')`),
  uniqueIndex('order_finance_refund_provider_ref_uq').on(t.provider, t.providerRef).where(sql`${t.providerRef} IS NOT NULL`),
  index('order_finance_refund_pending_idx').on(t.createdAt, t.id).where(sql`${t.state} IN ('ready','submitting','pending','unknown')`),
  check('order_finance_refund_identity_check', sql`length(${t.operationId}) BETWEEN 1 AND 128 AND ${t.requestHash} ~ '^[a-f0-9]{64}$' AND ${t.currency} ~ '^[A-Z]{3}$'`),
  check('order_finance_refund_value_check', sql`${t.amountMinor} > 0 AND ${t.externalMinor} BETWEEN 0 AND 9007199254740991 AND ${t.creditMinor} >= 0 AND ${t.externalMinor} + ${t.creditMinor} = ${t.amountMinor} AND ((${t.externalMinor} = 0 AND ${t.provider} IS NULL) OR (${t.externalMinor} > 0 AND ${t.provider} IS NOT NULL))`),
  check('order_finance_refund_state_check', sql`${t.state} IN ('ready','submitting','pending','unknown','executed','failed') AND ((${t.state} = 'ready' AND ${t.dispatchedAt} IS NULL) OR (${t.state} <> 'ready' AND ${t.dispatchedAt} IS NOT NULL))`),
  check('order_finance_refund_receipt_check', sql`((${t.state} = 'failed' AND ${t.errorCode} IS NOT NULL) OR (${t.state} <> 'failed' AND ${t.errorCode} IS NULL)) AND ((${t.state} = 'executed' AND ${t.externalMinor} > 0 AND ${t.providerRef} IS NOT NULL) OR ((${t.state} <> 'executed' OR ${t.externalMinor} = 0) AND ${t.providerRef} IS NULL))`),
])
export const orderFinanceRefundItem = pgTable('order_finance_refund_item', {
  refundId: uuid('refund_id').notNull().references(() => orderFinanceRefund.id), itemId: text('item_id').notNull(),
  position: integer('position').notNull(), amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  vendorMinor: bigint('vendor_minor', { mode: 'bigint' }).notNull(), netMinor: bigint('net_minor', { mode: 'bigint' }).notNull(),
  taxMinor: bigint('tax_minor', { mode: 'bigint' }).notNull(), externalMinor: bigint('external_minor', { mode: 'bigint' }).notNull(),
  creditMinor: bigint('credit_minor', { mode: 'bigint' }).notNull(),
}, t => [
  primaryKey({ columns: [t.refundId, t.itemId] }),
  uniqueIndex('order_finance_refund_item_position_uq').on(t.refundId, t.position),
  check('order_finance_refund_item_value_check', sql`${t.amountMinor} > 0 AND ${t.vendorMinor} BETWEEN 0 AND ${t.amountMinor} AND ${t.netMinor} >= 0 AND ${t.taxMinor} >= 0 AND ${t.netMinor} + ${t.taxMinor} = ${t.amountMinor} AND ${t.externalMinor} >= 0 AND ${t.creditMinor} >= 0 AND ${t.externalMinor} + ${t.creditMinor} = ${t.amountMinor} AND ${t.position} BETWEEN 0 AND 255`),
])
export type OrderFinanceSchema = OrdersSchema & AccountsDbSchema & {
  orderFinance: typeof orderFinance
  orderFinanceItem: typeof orderFinanceItem
  orderFinanceRefund: typeof orderFinanceRefund
  orderFinanceRefundItem: typeof orderFinanceRefundItem
}
export const orderFinanceSchema: OrderFinanceSchema = {
  ...ordersSchema, ...accountsDbSchema, orderFinance, orderFinanceItem, orderFinanceRefund, orderFinanceRefundItem,
}
