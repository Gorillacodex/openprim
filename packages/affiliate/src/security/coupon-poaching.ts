/**
 * Suppresses affiliate attribution when the referrer matches a coupon-site rule.
 */

import type { GuardResult } from './brand-keyword.js'

/** Default coupon aggregator domains (case-insensitive partial match on hostname). */
const DEFAULT_COUPON_DOMAINS = [
  'couponmama',
  'savii.co.il',
  'groupon',
  'vouchercloud',
  'zap.co.il/coupons',
  'hotukdeals',
  'dealspotr',
  'coupert',
  'honey',
  'piggyback',
  'cashback',
]

/**
 * Evaluate coupon-poaching.
 *
 * @param refererUrl      - Raw Referer header value.
 * @param couponDomains   - Additional coupon domains to block (merged with defaults).
 */
export function evaluateCouponPoaching(
  refererUrl: string,
  couponDomains: string[] = [],
): GuardResult {
  return evaluateConfiguredCouponPoaching(refererUrl, [...DEFAULT_COUPON_DOMAINS, ...couponDomains])
}

/** Checks the supplied rules against the referrer hostname and path. */
export function evaluateConfiguredCouponPoaching(refererUrl: string, allDomains: string[]): GuardResult {
  if (!refererUrl) {
    return { isSuspicious: false, codes: [], setCookie: true }
  }

  let url: URL
  try {
    url = new URL(refererUrl)
  } catch {
    return { isSuspicious: false, codes: [], setCookie: true }
  }

  const host = url.hostname.toLowerCase() + url.pathname.toLowerCase()
  const isCouponSite = allDomains.some((d) => host.includes(d.toLowerCase()))

  if (isCouponSite) {
    return {
      isSuspicious: true,
      codes: ['COUPON_POACHING'],
      setCookie: false,
    }
  }

  return { isSuspicious: false, codes: [], setCookie: true }
}
