import type { ReactNode } from 'react'
import type { CartAction } from '@openprim/commerce-cart'
import type { OwnedCart, OwnedCartMutation, OwnedCartScope } from '@openprim/commerce-cart/ownership'
import type { OwnedCartBindingError } from './errors.js'

export interface OwnedCartCommand { operationId: string; action: CartAction }
export interface OwnedCartBrowserClient { read(): Promise<unknown>; mutate(input: OwnedCartMutation): Promise<unknown> }
export interface OwnedCartProviderProps { client: OwnedCartBrowserClient; scope: OwnedCartScope; initialData?: OwnedCart | null; children: ReactNode }
export interface OwnedCartBindingState {
  data: OwnedCart | null
  busy: boolean
  needsRefresh: boolean
  canMutate: boolean
  pendingOperationId: string | null
  error: OwnedCartBindingError | null
  refresh(): Promise<OwnedCart | null>
  mutate(input: OwnedCartCommand): Promise<OwnedCart | null>
  retry(): Promise<OwnedCart | null>
}
