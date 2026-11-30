import { ledgerSchema } from '@platform-modules/ledger'
import { vestingSchema } from '@platform-modules/ledger/vesting'
import { accountsSchema } from '@platform-modules/ledger/accounts'
import { affiliateSchema } from '../schema.js'
import { hostHarnessTables } from './host-store-fixture.js'

/** PGLite harness: ledger-core + vesting + affiliate-owned tables + host stubs for test FraudHostStore impl. */
export const harnessSchema = {
  ...ledgerSchema,
  ...vestingSchema,
  ...affiliateSchema,
  ...accountsSchema,
  ...hostHarnessTables,
}

export type HarnessSchema = typeof harnessSchema
