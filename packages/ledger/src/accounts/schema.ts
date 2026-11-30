import { sql } from 'drizzle-orm'
import { bigint, check, foreignKey, index, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { ledgerEntries, ledgerSchema } from '../schema.js'
import { vestingSchema } from '../vesting-schema.js'
import type { AccountKind, AccountStatus, AccountReservationState, ReservationUse } from './types.js'

export const ledgerAccounts = pgTable('ledger_account', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerRef: text('owner_ref').notNull(),
  purpose: text('purpose').notNull(),
  currency: text('currency').notNull(),
  kind: text('kind').$type<AccountKind>().notNull(),
  status: text('status').$type<AccountStatus>().notNull().default('active'),
  walletOwnerId: text('wallet_owner_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
}, t => [
  uniqueIndex('ledger_account_owner_purpose_currency_uq').on(t.ownerRef, t.purpose, t.currency),
  uniqueIndex('ledger_account_wallet_uq').on(t.walletOwnerId),
  check('ledger_account_kind_ck', sql`${t.kind} IN ('cash', 'credit')`),
  check('ledger_account_status_ck', sql`${t.status} IN ('active', 'frozen')`),
  check('ledger_account_currency_ck', sql`${t.currency} ~ '^[A-Z]{3}$'`),
])

export const accountCredits = pgTable('ledger_account_credit', {
  id: uuid('id').primaryKey().references(() => ledgerEntries.id),
  accountId: uuid('account_id').notNull().references(() => ledgerAccounts.id),
  operationId: text('operation_id').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  reversedMinor: bigint('reversed_minor', { mode: 'bigint' }).notNull().default(sql`0`),
  sourceType: text('source_type').notNull(),
  sourceId: text('source_id').notNull(),
  matureAt: timestamp('mature_at', { withTimezone: true, precision: 3 }).notNull(),
  originalWithdrawableAt: timestamp('original_withdrawable_at', { withTimezone: true, precision: 3 }),
}, t => [
  uniqueIndex('ledger_account_credit_operation_uq').on(t.accountId, t.operationId),
  unique('ledger_account_credit_identity_uq').on(t.id, t.accountId),
  index('ledger_account_credit_source_idx').on(t.accountId, t.sourceType, t.sourceId),
  check('ledger_account_credit_amount_ck', sql`${t.amountMinor} > 0 AND ${t.reversedMinor} >= 0 AND ${t.reversedMinor} <= ${t.amountMinor}`),
])

export const accountReversals = pgTable('ledger_account_reversal', {
  id: uuid('id').primaryKey().references(() => ledgerEntries.id),
  accountId: uuid('account_id').notNull(),
  creditId: uuid('credit_id').notNull(),
  operationId: text('operation_id').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
}, t => [
  uniqueIndex('ledger_account_reversal_operation_uq').on(t.accountId, t.operationId),
  foreignKey({ name: 'ledger_account_reversal_source_fk', columns: [t.creditId, t.accountId], foreignColumns: [accountCredits.id, accountCredits.accountId] }),
  check('ledger_account_reversal_amount_ck', sql`${t.amountMinor} > 0`),
])

export const accountReservations = pgTable('ledger_account_reservation', {
  id: uuid('id').primaryKey().references(() => ledgerEntries.id),
  accountId: uuid('account_id').notNull().references(() => ledgerAccounts.id),
  operationId: text('operation_id').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
  restoredMinor: bigint('restored_minor', { mode: 'bigint' }).notNull().default(sql`0`),
  use: text('use').$type<ReservationUse>().notNull(),
  state: text('state').$type<AccountReservationState>().notNull().default('reserved'),
}, t => [
  uniqueIndex('ledger_account_reservation_operation_uq').on(t.accountId, t.operationId),
  unique('ledger_account_reservation_identity_uq').on(t.id, t.accountId),
  check('ledger_account_reservation_use_ck', sql`${t.use} IN ('purchase', 'payout')`),
  check('ledger_account_reservation_amount_ck', sql`${t.amountMinor} > 0 AND ${t.restoredMinor} >= 0 AND ${t.restoredMinor} <= ${t.amountMinor}`),
  check('ledger_account_reservation_state_ck', sql`${t.state} IN ('reserved', 'consumed', 'released') AND ((${t.state} = 'released') = (${t.restoredMinor} = ${t.amountMinor}))`),
])

export const accountRestorations = pgTable('ledger_account_restoration', {
  id: uuid('id').primaryKey().references(() => ledgerEntries.id),
  accountId: uuid('account_id').notNull(),
  reservationId: uuid('reservation_id').notNull(),
  operationId: text('operation_id').notNull(),
  amountMinor: bigint('amount_minor', { mode: 'bigint' }).notNull(),
}, t => [
  uniqueIndex('ledger_account_restoration_operation_uq').on(t.accountId, t.operationId),
  foreignKey({ name: 'ledger_account_restoration_source_fk', columns: [t.reservationId, t.accountId], foreignColumns: [accountReservations.id, accountReservations.accountId] }),
  check('ledger_account_restoration_amount_ck', sql`${t.amountMinor} > 0`),
])

export const accountAuthorizations = pgTable('ledger_account_authorization', {
  accountId: uuid('account_id').notNull(),
  creditId: uuid('credit_id').notNull(),
  operationId: text('operation_id').notNull(),
  withdrawableAt: timestamp('withdrawable_at', { withTimezone: true, precision: 3 }).notNull(),
}, t => [
  primaryKey({ columns: [t.accountId, t.operationId] }),
  foreignKey({ name: 'ledger_account_authorization_source_fk', columns: [t.creditId, t.accountId], foreignColumns: [accountCredits.id, accountCredits.accountId] }),
])

export const accountsSchema = { ledgerAccounts, accountCredits, accountReversals, accountReservations, accountRestorations, accountAuthorizations }
export const accountsDbSchema = { ...ledgerSchema, ...vestingSchema, ...accountsSchema }
export type AccountsSchema = typeof accountsSchema
export type AccountsDbSchema = typeof accountsDbSchema
