import type { Querier } from '@platform-modules/db'
import type { BindReferralInput } from './attribution.js'
import type { FraudHostStore } from './fraud/host-store.js'
import type { AdapterConfig, SignupCtx, PipelineResult } from './fraud/types.js'
import { registerFraudAdapters } from './fraud/register-all.js'
import { runFraudPipeline } from './fraud/registry.js'

export class ReferralSettingsNotFoundError extends Error {
  readonly code = 'REFERRAL_SETTINGS_NOT_FOUND' as const
  readonly _affiliateError = 'ReferralSettingsNotFoundError' as const

  constructor(message = 'referral_settings row not found — run migration seed') {
    super(message)
    this.name = 'ReferralSettingsNotFoundError'
  }
}

export function isReferralSettingsNotFoundError(
  e: unknown,
): e is ReferralSettingsNotFoundError {
  return (
    typeof e === 'object' &&
    e !== null &&
    (e as { _affiliateError?: unknown })._affiliateError === 'ReferralSettingsNotFoundError'
  )
}

async function loadFraudConfig(host: FraudHostStore): Promise<Record<string, AdapterConfig>> {
  // `referral_settings` is host-resident (not affiliate-owned schema): the FETCH
  // routes through FraudHostStore. null row → fail loud in the module.
  const fraudConfig = await host.getFraudConfig()
  if (fraudConfig === null) {
    throw new ReferralSettingsNotFoundError()
  }
  return fraudConfig
}

/** The existing signup screening body, shared by actual binding and an authorized incentive retry. */
export async function evaluateReferralSignup(
  db: Querier<Record<string, unknown>>,
  args: BindReferralInput,
  requireEvaluation: boolean,
): Promise<PipelineResult> {
  registerFraudAdapters()

  const fraudConfig = await loadFraudConfig(args.host)
  const signupCtx: SignupCtx = {
    db,
    host: args.host,
    refereeUserId: args.refereeUserId,
    refereeEmail: args.refereeEmail ?? '',
    refereePhone: args.refereePhone,
    visitorId: args.visitorId,
    ipHash: args.ipHash,
    cfBotScore: args.cfBotScore,
  }
  return runFraudPipeline({
    point: 'SIGNUP',
    ctx: signupCtx,
    userId: args.refereeUserId,
    fraudConfig,
    db,
    persistEvents: true,
    requireEvaluation,
  })
}
