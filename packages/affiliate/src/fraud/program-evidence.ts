import { and, eq } from 'drizzle-orm'
import { programConversion } from '../conversions/tables.js'
import { FraudContextError } from './errors.js'
import type { ProgramEarnCtx } from './types.js'

/** The modern EARN context must resolve to this exact persisted purchase/party/currency tuple. */
export async function readProgramEarnEvidence(ctx: ProgramEarnCtx): Promise<{ ipHash: string; attributedAt: Date }> {
  const [row] = await ctx.db.select({ ipHash: programConversion.ipHash, attributedAt: programConversion.attributedAt })
    .from(programConversion).where(and(eq(programConversion.id, ctx.programConversionId),
      eq(programConversion.checkoutId, ctx.purchaseId), eq(programConversion.buyerUserId, ctx.refereeUserId),
      eq(programConversion.beneficiaryUserId, ctx.referrerUserId), eq(programConversion.currency, ctx.currency))).limit(1)
  if (!row || typeof row.ipHash !== 'string' || !/^[a-f0-9]{16}$/.test(row.ipHash)
    || !(row.attributedAt instanceof Date) || !Number.isFinite(row.attributedAt.getTime())) throw new FraudContextError('programConversion')
  return { ipHash: row.ipHash, attributedAt: new Date(row.attributedAt) }
}
