import type { ReactNode } from 'react'
import type { EnrollAffiliateInput, CreateProgramLinkInput, SetProgramLinkActiveInput,
  ProgramEnrollment, ProgramLinkPage, ProgramLinkCursor } from '@platform-modules/affiliate/programs'
import type { ProgramConversionPage, ProgramConversionCursor } from '@platform-modules/affiliate/conversions'
import type { ReferralWelcome } from '@platform-modules/affiliate/welcome'
import type { ReviewedPayout } from '@platform-modules/affiliate/payouts'
import type { AccountBalance } from '@platform-modules/ledger/accounts'
import type { ProgramBindingError } from './errors.js'

export interface ProgramDisplayPolicy {
  programKey: string; kind: 'affiliate' | 'referral'; currency: string
  accountPurpose: string; accountKind: 'cash' | 'credit'; termsVersion: string
}
export interface ProgramWorkspace {
  ownerUserId: string
  programs: ProgramDisplayPolicy[]
  enrollment: ProgramEnrollment | null
  links: ProgramLinkPage
  conversions: ProgramConversionPage
  welcomes: ReferralWelcome[]
  balances: AccountBalance[]
  payouts: ReviewedPayout[]
}
export interface ProgramReadInput { programKey?: string; linksCursor?: ProgramLinkCursor; conversionsCursor?: ProgramConversionCursor }
export interface ProgramPayoutInput { operationId: string; programKey: string; currency: string; amountMinor: bigint }
export interface ProgramBrowserClient {
  read(input: ProgramReadInput): Promise<unknown>
  enroll(input: EnrollAffiliateInput): Promise<unknown>
  createLink(input: CreateProgramLinkInput): Promise<unknown>
  setLinkActive(input: SetProgramLinkActiveInput): Promise<unknown>
  requestPayout(input: ProgramPayoutInput): Promise<unknown>
  cancelPayout(payoutId: string): Promise<unknown>
  mature(programKey: string, currency: string): Promise<unknown>
}
export interface ProgramProviderProps {
  client: ProgramBrowserClient; userId: string; scopeKey: string; initialData?: ProgramWorkspace | null; children: ReactNode
}
export interface ProgramBindingState {
  data: ProgramWorkspace | null; busy: boolean; needsRefresh: boolean; error: ProgramBindingError | null
  refresh(input?: ProgramReadInput): Promise<ProgramWorkspace | null>
  enroll(input: EnrollAffiliateInput): Promise<ProgramWorkspace | null>
  createLink(input: CreateProgramLinkInput): Promise<ProgramWorkspace | null>
  setLinkActive(input: SetProgramLinkActiveInput): Promise<ProgramWorkspace | null>
  requestPayout(input: ProgramPayoutInput): Promise<ProgramWorkspace | null>
  cancelPayout(payoutId: string): Promise<ProgramWorkspace | null>
  mature(programKey: string, currency: string): Promise<ProgramWorkspace | null>
}
