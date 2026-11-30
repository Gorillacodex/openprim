import type { ReactNode } from 'react'
import type { AccountBalance } from '@platform-modules/ledger/accounts'
import type { SellerProfile, SellerEarningPage, SellerPayoutPage, SellerDestinationView,
  SellerListInput, SellerApplicationInput, SellerShippingInput, RequestSellerPayoutInput } from '@platform-modules/commerce-marketplace/settlement'
import type { SellerBindingError } from './errors.js'

export interface SellerWorkspaceRequest { earnings?: SellerListInput; payouts?: SellerListInput }
export interface SellerWorkspace {
  profile: SellerProfile | null
  balances: AccountBalance[]
  earnings: SellerEarningPage
  payouts: SellerPayoutPage
  destinations: SellerDestinationView[]
}
/** The server derives the actor and composes native read APIs after the requested existing operation. */
export interface SellerWorkspaceClient {
  read(input: SellerWorkspaceRequest): Promise<unknown>
  apply(input: SellerApplicationInput): Promise<unknown>
  saveShipping(input: SellerShippingInput): Promise<unknown>
  requestPayout(input: RequestSellerPayoutInput): Promise<unknown>
  cancelPayout(payoutId: string): Promise<unknown>
  mature(currency: string): Promise<unknown>
}
export interface SellerSettlementProviderProps {
  client: SellerWorkspaceClient
  userId: string
  scopeKey: string
  initialData?: SellerWorkspace | null
  children: ReactNode
}
export interface SellerWorkspaceBinding {
  data: SellerWorkspace | null
  busy: boolean
  needsRefresh: boolean
  error: SellerBindingError | null
  refresh(input?: SellerWorkspaceRequest): Promise<SellerWorkspace | null>
  apply(input: SellerApplicationInput): Promise<SellerWorkspace | null>
  saveShipping(input: SellerShippingInput): Promise<SellerWorkspace | null>
  requestPayout(input: RequestSellerPayoutInput): Promise<SellerWorkspace | null>
  cancelPayout(payoutId: string): Promise<SellerWorkspace | null>
  mature(currency: string): Promise<SellerWorkspace | null>
}
