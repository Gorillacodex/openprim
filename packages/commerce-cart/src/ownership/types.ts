import type { Cart, CartAction } from '../types.js'

export interface OwnedCartScope { ownerRef: string; scopeKey: string; currency: string }
export interface OwnedCart extends OwnedCartScope { revision: number; cart: Cart }
export interface OwnedCartMutation { operationId: string; expectedRevision: number; action: CartAction }
