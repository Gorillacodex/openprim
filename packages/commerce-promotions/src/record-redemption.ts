import { sql } from 'drizzle-orm'
import { getTransactionIdentity, type Transaction } from '@platform-modules/db'
import { PromoQuotaExhaustedError, PromoValidationError } from './errors.js'
import type { PromotionsSchema } from './schema.js'
import { assertUuid } from './types.js'

type SqlRow = Record<string, unknown>

function firstRow(res: unknown): SqlRow | undefined {
  const rows = (Array.isArray(res) ? res : (res as { rows?: SqlRow[] }).rows) ?? []
  return rows[0]
}

export async function claimRedemptionQuota(
  tx: Transaction<PromotionsSchema>,
  promoId: string,
  userId: string | null,
  allowManaged: boolean,
): Promise<boolean> {
  getTransactionIdentity(tx)
  assertUuid(promoId, 'promoId')

  const capRes = await tx.execute(sql`
    SELECT per_user_cap, operation_id
    FROM promo
    WHERE id = ${promoId}::uuid
    FOR UPDATE
  `)
  const capRow = firstRow(capRes)
  if (!allowManaged && capRow?.operation_id != null) throw new PromoValidationError('lifecycle')
  const perUserCap =
    capRow?.per_user_cap === null || capRow?.per_user_cap === undefined
      ? null
      : Number(capRow.per_user_cap)

  if (userId !== null && perUserCap !== null) {
    const perUserRes = await tx.execute(sql`
      INSERT INTO promo_user_usage (promo_id, user_id, uses)
      VALUES (${promoId}::uuid, ${userId}, 1)
      ON CONFLICT (promo_id, user_id)
      DO UPDATE SET
        uses = promo_user_usage.uses + 1,
        updated_at = NOW()
      WHERE promo_user_usage.uses < ${perUserCap}
      RETURNING uses
    `)
    if (!firstRow(perUserRes)) {
      throw new PromoQuotaExhaustedError('per_user')
    }
  }

  const globalRes = await tx.execute(sql`
    UPDATE promo
    SET uses = uses + 1, updated_at = NOW()
    WHERE id = ${promoId}::uuid
      AND (max_uses IS NULL OR uses < max_uses)
    RETURNING uses
  `)
  if (!firstRow(globalRes)) {
    throw new PromoQuotaExhaustedError('global')
  }
  return userId !== null && perUserCap !== null
}

/** Legacy quota entry: managed promotions must use their authoritative reservation lifecycle. */
export async function recordRedemption(
  tx: Transaction<PromotionsSchema>,
  promoId: string,
  userId: string | null,
): Promise<void> {
  await claimRedemptionQuota(tx, promoId, userId, false)
}
