import { afterEach, describe, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { makeTestDb, closeTestDb } from './pglite-db.js'
import { createPgliteMaturityHostStore } from './maturity-host-store-fixture.js'
import { createPgliteFraudHostStore } from './host-store-fixture.js'

afterEach(closeTestDb)

describe('test host adapters preserve active-transaction query results', () => {
  it('returns identical settings and real redemption facts inside and outside a transaction', async () => {
    const db = await makeTestDb()
    const dealId = crypto.randomUUID(), sourceId = crypto.randomUUID()
    await db.execute(sql`UPDATE referral_settings SET hold_days=7, dispute_window_days=35 WHERE id=1`)
    await db.execute(sql`INSERT INTO deals(id,deal_type,window_end) VALUES (${dealId}::uuid,'COUPON','2030-01-02T00:00:00Z')`)
    await db.execute(sql`INSERT INTO purchases(id,deal_id,created_at,redeemed_at) VALUES (${sourceId}::uuid,${dealId}::uuid,'2020-01-01T00:00:00Z','2020-01-02T00:00:00Z')`)
    const refs = [{ sourceType: 'purchase', sourceId }]
    const outside = createPgliteMaturityHostStore(db)
    expect(await outside.getReferralSettings()).toEqual({ holdDays: 7, disputeWindowDays: 35 })
    const facts = await outside.getRedemptionFacts(refs)
    expect(facts).toMatchObject([{ sourceType: 'purchase', sourceId, kind: 'coupon', redeemedAt: new Date('2020-01-02T00:00:00Z') }])
    await db.transaction(async tx => {
      const inside = createPgliteMaturityHostStore(tx)
      expect(await inside.getReferralSettings()).toEqual({ holdDays: 7, disputeWindowDays: 35 })
      expect(await inside.getRedemptionFacts(refs)).toEqual(facts)
    })
  })

  it('returns identical fraud counts and configured policy through the transaction facade', async () => {
    const db = await makeTestDb()
    const config = { 'phone-required-earn': { enabled: true } }
    await db.execute(sql`UPDATE referral_settings SET fraud_config=${JSON.stringify(config)}::jsonb WHERE id=1`)
    const outside = createPgliteFraudHostStore(db)
    const referrerId = crypto.randomUUID()
    const observed = {
      cards: await outside.countDistinctReferrersForRefereeCardFingerprint('test-fingerprint', referrerId),
      domains: await outside.countSignupsByEmailDomainInWindow('example.test', 24),
      conversion: await outside.getLinkConversionStats(referrerId, 30),
      config: await outside.getFraudConfig(),
    }
    expect(observed).toEqual({ cards: 0, domains: 0, conversion: { clicks: 0, conversions: 0 }, config })
    await db.transaction(async tx => {
      const inside = createPgliteFraudHostStore(tx)
      expect(await inside.countDistinctReferrersForRefereeCardFingerprint('test-fingerprint', referrerId)).toBe(observed.cards)
      expect(await inside.countSignupsByEmailDomainInWindow('example.test', 24)).toBe(observed.domains)
      expect(await inside.getLinkConversionStats(referrerId, 30)).toEqual(observed.conversion)
      expect(await inside.getFraudConfig()).toEqual(config)
    })
  })
})
