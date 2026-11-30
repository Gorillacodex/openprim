import type { ProductInput } from '@platform-modules/commerce-catalog'

export type VendorStatus = 'pending' | 'approved' | 'suspended'

export interface Vendor {
  id: string
  ownerUserId: string
  name: string
  status: VendorStatus
  commissionBps: number
  createdAt: Date
  updatedAt: Date
}

export interface ApplyAsVendorInput {
  ownerUserId: string
  name: string
}

export type ProductPatch = Partial<
  Pick<
    ProductInput,
    'slug' | 'title' | 'description' | 'status' | 'media' | 'tags' | 'availableFrom' | 'availableUntil'
  >
>

export const DEFAULT_COMMISSION_BPS = 1000

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
