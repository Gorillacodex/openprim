import { describe, expect, it } from 'vitest'
import { PromotionLifecycleError } from '@platform-modules/commerce-promotions/lifecycle'
import { safely, isMarketplaceDocumentError } from './errors.js'

describe('native marketplace document error boundary', () => {
  it.each(['PROMOTION_REJECTED', 'PROMOTION_NOT_FOUND', 'PROMOTION_CONFLICT'] as const)('preserves known public promotion outcome %s', async code => {
    const original = new PromotionLifecycleError(code, undefined, code === 'PROMOTION_REJECTED' ? 'inactive' : undefined)
    await expect(safely(async () => { throw original })).rejects.toBe(original)
    await expect(safely(async () => { throw { name: original.name, code: original.code, httpStatus: original.httpStatus, message: original.code } }))
      .rejects.toMatchObject({ name: 'PromotionLifecycleError', code: original.code, httpStatus: original.httpStatus })
  })
  it('still redacts arbitrary SQL/provider exceptions and malformed native error lookalikes', async () => {
    for (const error of [new Error('private source SQL'), { name: 'PromotionLifecycleError', code: 'PROMOTION_REJECTED', httpStatus: 200, message: 'private' }]) {
      await expect(safely(async () => { throw error })).rejects.toSatisfy((value: unknown) => isMarketplaceDocumentError(value)
        && value.code === 'MARKETPLACE_DOCUMENT_INTEGRITY' && !value.message.includes('private'))
    }
  })
})
